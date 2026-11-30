# Support Tickets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Students (signed in or out, including suspended ones) send support requests from the app; admins answer them in the Staff Console; students follow and reply through a private e-mailed link.

**Architecture:** New NestJS `support` module (two tables, public + staff controllers, e-mails through the existing `IEmail`), a static page at `/support` served like `/coupon`, a Staff Console page `pages/support.js`, and a Flutter `features/support/` screen reached from sign-in and Account. A `reason: 'ACCOUNT_SUSPENDED'` tag on the suspended error drives the app.

**Tech Stack:** NestJS 10 + TypeORM + PostgreSQL, Jest (unit + `test:int` on real Postgres), vanilla JS console/pages, Flutter (go_router, `ViewModel`, `MockApiClient`).

**Spec:** `docs/superpowers/specs/2026-11-29-support-tickets-design.md` — read it first; this plan does not repeat its rationale.

## Global Constraints

- Branch: `feature/support-tickets`. Commit after every task; message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Modules talk only through `src/contracts/` + injection tokens; `npm run deps:check` must pass.
- Reference format `SUP-` + 6 chars from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`.
- Link token: 16 random bytes, base64url, 22 chars; store only SHA-256 hex. Link: `${PUBLIC_BASE_URL}/support/#t=<token>`.
- Limits: requester message 1–2000 chars, staff 1–4000 (trimmed); 5 new tickets / 10 min / IP (`SUPPORT_CREATE_LIMIT`, default 5); 10 requester replies / 10 min / IP; ≤3 open+answered tickets per reply e-mail.
- Link usable while `open`/`answered`, and ≤30 days after `closed_at`.
- `POST /support/tickets` responds `201 { reference }` identically whether or not the account exists.
- Staff routes `@StaffOnly('admin')`. Staff actions emit `DomainEvent.StaffAction` with action `support.replied|support.closed|support.reopened|support.email_resent`, target = reference, details `{ ticketId }` — never message text.
- Tokens never logged in production; in non-production the support module logs the link at debug level.
- All user text in console/page rendered with `textContent`/`h()`, never HTML. No inline scripts (CSP).
- New test cases get rows in `docs/testing/test-cases.csv` starting at `TC-M1-106`, Requirement column `SUP (support design 2026-11-29)`, then `npm run test:matrix`.
- Every new route documented in `contracts/openapi.yaml` in the task that adds it.

## Review Focus

1. Account e-mail typed in other capitals / with spaces (`  Ali@AUCEgypt.edu `) must still match the account — Task 5 test `matches the account case-insensitively`.
2. A student on a closed ticket whose link is 31 days old gets the "isn't valid" message, not a 500 — Task 3 `isLinkUsable` boundary test + Task 5 by-token 404 test.
3. E-mail provider down at creation: the student still gets a reference, the console shows the failure and Resend works — Task 5 + Task 6 tests with `failNext()`.
4. Resend issues a new link and the old one stops working — Task 6 test `resend rotates the token`.
5. Message with HTML (`<script>alert(1)</script>`) shows as text in e-mail HTML, page and console — Task 3 escape test; Tasks 7–8 use `textContent` only (reviewer checks).

---

### Task 1: Tag the suspended error with a reason

**Files:**
- Modify: `backend/src/common/errors/app-error.ts:24` — `static notAllowed(message = 'You are not allowed to do this.', details?: unknown)`
- Modify: `backend/src/modules/accounts/auth.service.ts:125,182` — pass `{ reason: 'ACCOUNT_SUSPENDED' }`
- Modify: `contracts/openapi.yaml` — document `ACCOUNT_SUSPENDED` as a `details.reason` of 403 on `/auth/login` and protected routes
- Test: `backend/test/unit/auth.service.spec.ts`

**Interfaces:**
- Produces: 403 body `{ code: 'NOT_ALLOWED', message: 'This account has been suspended. Contact support if you think this is a mistake.', details: { reason: 'ACCOUNT_SUSPENDED' } }` from sign-in and from `verifyAccessToken`.

- [ ] **Step 1: Write failing tests** `TC-M1-106 a suspended account's sign-in and access token are refused with reason ACCOUNT_SUSPENDED`: using the spec file's existing fakes, a suspended user → `login` rejects with `AppError` where `code === 'NOT_ALLOWED'` and `details` equals `{ reason: 'ACCOUNT_SUSPENDED' }`; same for `verifyAccessToken` on a valid token of a now-suspended user.
- [ ] **Step 2: Run** `cd backend && npx jest test/unit/auth.service.spec.ts -t TC-M1-106` — expect FAIL (details undefined).
- [ ] **Step 3: Implement** the `details` parameter and the two call sites. Staff sign-in unchanged.
- [ ] **Step 4: Run** the same command — PASS; then `npm test` — all PASS.
- [ ] **Step 5:** Add the TC row, update openapi, commit `Suspended sign-in error carries reason ACCOUNT_SUSPENDED`.

### Task 2: Redact tokens from logged request URLs

**Files:**
- Create: `backend/src/common/logging/redact-url.ts` — `export function redactUrl(url: string): string`
- Modify: `backend/src/common/logging/logging.module.ts:31-37` — serializer uses `url: redactUrl(req.url)`
- Test: `backend/test/unit/redact-url.spec.ts`

- [ ] **Step 1: Write failing test** `TC-M1-107 request logs hide link tokens`:
```ts
expect(redactUrl('/api/v1/support/by-token/abcDEF123_-abcDEF123_/messages')).toBe('/api/v1/support/by-token/[redacted]/messages');
expect(redactUrl('/api/v1/coupons/by-token/abcDEF123_-abcDEF123_?x=1')).toBe('/api/v1/coupons/by-token/[redacted]?x=1');
expect(redactUrl('/receipt/SOMETOKEN')).toBe('/receipt/[redacted]');
expect(redactUrl('/api/v1/venues?q=cafe')).toBe('/api/v1/venues?q=cafe');
```
Also check the real receipt route paths in `backend/src/modules/qr-codes/*controller.ts` and add one assertion per receipt path that carries a token.
- [ ] **Step 2: Run** `npx jest test/unit/redact-url.spec.ts` — FAIL (module missing).
- [ ] **Step 3: Implement** with one regex per token-bearing path segment (`/support/by-token/`, `/coupons/by-token/`, receipt paths), replacing the next path segment.
- [ ] **Step 4: Run** — PASS; `npm test` PASS.
- [ ] **Step 5:** TC row, commit `Hide link tokens in request logs`.

### Task 3: Support rules (pure functions)

**Files:**
- Create: `backend/src/modules/support/support.rules.ts`
- Test: `backend/test/unit/support.rules.spec.ts`

**Interfaces — Produces:**
```ts
export const SUPPORT_REFERENCE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const REQUESTER_MESSAGE_MAX = 2000;
export const STAFF_MESSAGE_MAX = 4000;
export const MAX_UNRESOLVED_PER_REPLY_EMAIL = 3;
export const LINK_DAYS_AFTER_CLOSE = 30;
export function generateReference(random?: (size: number) => Buffer): string;
export function newSupportToken(random?: (size: number) => Buffer): string;
export function hashSupportToken(token: string): string;            // sha256 hex
export function supportLink(publicBaseUrl: string, token: string): string;
export function isLinkUsable(t: { status: SupportStatus; closedAt: Date | null }, now: Date): boolean;
export function confirmationEmail(a: { to: string; reference: string; message: string; link: string }): EmailMessage;
export function replyEmail(a: { to: string; reference: string; reply: string; link: string }): EmailMessage;
```
(`SupportStatus` from Task 4's contract — create the contract types file first in this task if needed, or define the union locally and switch to the import in Task 4.)

- [ ] **Step 1: Write failing tests** (`TC-M1-108 support references, tokens, links and e-mails`):
  - `generateReference()` matches `/^SUP-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/`; with a fixed `random` returning zeros → `'SUP-222222'`.
  - `newSupportToken()` matches `/^[A-Za-z0-9_-]{22}$/`; `hashSupportToken('x')` equals `createHash('sha256').update('x').digest('hex')`.
  - `supportLink('https://s.example/', 'T')` → `'https://s.example/support/#t=T'`.
  - `isLinkUsable`: open → true; closed 30 days ago exactly → true; closed 30 days + 1 ms → false.
  - `confirmationEmail` subject `'We got your StudySpot request SUP-ABC234'`, `text` contains the link and the message; `replyEmail` subject `'StudySpot support replied to SUP-ABC234'`, text contains reply and link; for message `'<script>alert(1)</script>'` the `html` contains `&lt;script&gt;` and not `<script>`. Neither e-mail mentions whether an account exists.
- [ ] **Step 2: Run** `npx jest test/unit/support.rules.spec.ts` — FAIL.
- [ ] **Step 3: Implement.** Reference: draw 6 random bytes, map each `% alphabet.length` (bias acceptable). Reuse an existing HTML-escape helper if one is exported (see `rewards.rules.ts`), else a local one.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5:** TC row, commit `Support ticket rules: references, tokens, links, e-mails`.

### Task 4: Schema, entities and contract

**Files:**
- Create: `backend/src/db/entities/support.entities.ts` — `SupportTicketEntity`, `SupportMessageEntity` (columns exactly as spec §4.1, incl. `sent_signed_in`, `closed_at`)
- Modify: `backend/src/db/entities/index.ts` — export + add both to `ALL_ENTITIES`
- Create: `backend/src/db/migrations/1792946644004-SupportTickets.ts` — enums `support_topic`, `support_status`, `support_author`; both tables; FKs (`user_id`/`staff_user_id` ON DELETE SET NULL, `ticket_id` CASCADE); unique `reference`, unique `access_token_hash`; indexes `(status, last_message_at DESC)`, `(reply_email)`, `(account_email)`; `down` drops all
- Create: `backend/src/contracts/support.contract.ts`; export from `contracts/index.ts`
- Test: `backend/test/int/support.int-spec.ts` (new; boilerplate copied from `staff-accounts.int-spec.ts`)

**Interfaces — Produces** (`support.contract.ts`):
```ts
export const SUPPORT = Symbol('ISupport');
export type SupportTopic = 'account_suspended' | 'sign_in' | 'other';
export type SupportStatus = 'open' | 'answered' | 'closed';
export type SupportAuthor = 'requester' | 'staff';
export interface NewSupportTicket { topic: SupportTopic; accountEmail: string; replyEmail: string; message: string }
export interface SupportThreadView { reference: string; topic: SupportTopic; status: SupportStatus; createdAt: string;
  messages: { author: SupportAuthor; body: string; createdAt: string }[] }
export interface SupportTicketRow { id: string; reference: string; topic: SupportTopic; status: SupportStatus;
  accountEmail: string; replyEmail: string; messageCount: number; lastMessageAt: string; lastAuthor: SupportAuthor; emailFailed: boolean }
export interface SupportAccountSummary { id: string; displayName: string; email: string; role: UserRole; suspended: boolean; createdAt: string }
export interface SupportTicketDetail { id: string; reference: string; topic: SupportTopic; status: SupportStatus;
  accountEmail: string; replyEmail: string; createdAt: string; lastMessageAt: string; sentSignedIn: boolean;
  lastEmailError: string | null; account: SupportAccountSummary | null;
  messages: { author: SupportAuthor; staffName: string | null; body: string; createdAt: string }[] }
export interface SupportListFilter { status?: SupportStatus | 'unresolved' | 'all'; topic?: SupportTopic; q?: string; limit?: number }
export interface ISupport {
  createTicket(input: NewSupportTicket, signedIn?: AuthUser): Promise<{ reference: string }>;
  getThread(token: string): Promise<SupportThreadView>;
  addRequesterMessage(token: string, message: string): Promise<SupportThreadView>;
  listTickets(filter: SupportListFilter): Promise<SupportTicketRow[]>;
  getTicket(id: string): Promise<SupportTicketDetail>;
  reply(staffUserId: string, id: string, message: string, close: boolean): Promise<SupportTicketDetail>;
  close(staffUserId: string, id: string): Promise<SupportTicketDetail>;
  reopen(staffUserId: string, id: string): Promise<SupportTicketDetail>;
  resendEmail(staffUserId: string, id: string): Promise<SupportTicketDetail>;
}
```

- [ ] **Step 1: Write failing int test** `TC-M1-109 support tables exist after migrations`: after `runMigrations()`, `SELECT to_regclass('support_tickets')` and `('support_messages')` are non-null; inserting two tickets with the same `reference` fails with code `23505`.
- [ ] **Step 2: Run** `cd backend && npm run test:int -- support` (Postgres from `npm run setup` running) — FAIL.
- [ ] **Step 3: Implement** entities, migration, contract.
- [ ] **Step 4: Run** — PASS; `npm run build` and `npm run deps:check` PASS.
- [ ] **Step 5:** TC row, commit `Support tickets schema and contract`.

### Task 5: Support service — public flow

**Files:**
- Create: `backend/src/modules/support/support.service.ts` — `SupportService implements ISupport` (all methods; staff ones may throw `AppError.notImplemented` until Task 6 — or implement all here if simpler, Task 6 then only adds the controller and tests)
- Create: `backend/src/modules/support/dto/support.dto.ts` — `CreateTicketDto` (`@IsIn` topic, `@IsEmail` + `@MaxLength(254)` both e-mails, trimmed; message `@Length(1, 2000)` after trim), `RequesterMessageDto` (`message` 1–2000)
- Create: `backend/src/modules/support/support.controller.ts` — routes below
- Create: `backend/src/modules/support/support.module.ts` — imports `TypeOrmModule.forFeature([SupportTicketEntity, SupportMessageEntity, UserEntity])`, `AccountsModule` (guards), the e-mail adapter module, `ClockModule`; provides `SUPPORT`
- Modify: `backend/src/app.module.ts` — import `SupportModule`
- Modify: `backend/src/config/env.validation.ts` — `SUPPORT_CREATE_LIMIT: Joi.number().integer().min(1).default(5)`
- Modify: `contracts/openapi.yaml` — the three public routes
- Test: `backend/test/int/support.int-spec.ts`

**Routes:**
- `POST /support/tickets` — `@UseGuards(OptionalAuthGuard)`, `@Throttle({ default: { limit: Number(process.env.SUPPORT_CREATE_LIMIT ?? 5), ttl: 600_000 } })`, `@HttpCode(201)`, `@OptionalUser()` → `createTicket(dto, user)`.
- `GET /support/by-token/:token` → `getThread`.
- `POST /support/by-token/:token/messages` — `@Throttle({ default: { limit: 10, ttl: 600_000 } })`, `@HttpCode(200)` → `addRequesterMessage`.

**Behaviour (service):**
- E-mails lower-cased + trimmed. If `signedIn` → `accountEmail = signedIn.email`, `userId = signedIn.id`, `sentSignedIn = true`; else `userId` = id of user with `lower(email) = accountEmail` or null.
- Unresolved count for `reply_email` ≥ 3 → `AppError` `RATE_LIMITED`, message `"You already have open requests. Reply to one of those from the link we e-mailed you."`.
- Insert ticket + first message in one transaction; on `23505` for `reference` retry with a new reference (max 5).
- Send `confirmationEmail`; on `AdapterUnavailableError` set `last_email_error = 'E-mail could not be sent (' + reason + ')'`, never throw. On success clear it. When `NODE_ENV !== 'production'`, `logger.debug({ reference, link }, 'Support link')`.
- `getThread` / `addRequesterMessage`: unknown hash or `!isLinkUsable` → `AppError.notFound("This link isn't valid. Send a new request from the StudySpot app.")`. Message author `requester`; status → `open`, `closed_at` → null, `last_message_at` → now. No e-mail.

- [ ] **Step 1: Write failing int tests** (seed a student `ali@aucegypt.edu`, suspended):
  - `TC-M1-110 a request for an unknown and a known e-mail get the same answer`: both POSTs → 201, body keys exactly `['reference']`, reference matches the format.
  - `matches the account case-insensitively`: accountEmail `'  ALI@AUCEgypt.edu '` → row `user_id` = Ali's id.
  - `TC-M1-111 the confirmation goes to the reply e-mail with a working link`: replyEmail `real@gmail.com`; `app.get(EMAIL)` (FakeEmailAdapter) `.sent` last item `to === 'real@gmail.com'`; extract `#t=(…)` from text; `GET /support/by-token/<t>` → 200, `messages.length === 1`, no `replyEmail`/`accountEmail`/`staffName` keys anywhere in body.
  - `TC-M1-112 the student replies through the link`: POST message → 200, 2 messages, status `open`.
  - bad token → 404 with the "isn't valid" message; closed ticket with `closed_at = now - 31 days` (set via SQL) → 404.
  - fourth unresolved ticket for the same reply e-mail → 429 `RATE_LIMITED`.
  - signed-in request (app access token of an active student, accountEmail typed as someone else's) → row `account_email` = the student's, `sent_signed_in = true`; an invalid Bearer token → 201 and `sent_signed_in = false`.
  - `failNext()` then create → 201 with reference, row `last_email_error` non-null.
  - message of 2001 chars → 400.
- [ ] **Step 2: Run** `npm run test:int -- support` — FAIL.
- [ ] **Step 3: Implement** module, DTOs, controller, service public methods.
- [ ] **Step 4: Run** — PASS; `npm test`, `npm run lint`, `npm run deps:check` PASS.
- [ ] **Step 5:** TC rows, openapi, commit `Support module: send a request and follow it by link`.

### Task 6: Staff support API

**Files:**
- Create: `backend/src/modules/support/staff-support.controller.ts` (registered in `SupportModule`)
- Create/Modify: DTOs `SupportListQuery` (status `open|answered|closed|unresolved|all` — `all` means no status filter, topic, q 1–100 trimmed, limit 1–200 default 200), `StaffReplyDto` (`message` 1–4000, `close?: boolean`)
- Modify: `support.service.ts` — staff methods
- Modify: `contracts/openapi.yaml`
- Test: `backend/test/int/support.int-spec.ts`

**Routes** (all `@StaffOnly('admin')`, prefix `staff/support/tickets`): `GET /`, `GET /:id`, `POST /:id/replies`, `POST /:id/close`, `POST /:id/reopen`, `POST /:id/resend-email` (all POSTs `@HttpCode(200)`, `ParseUUIDPipe` on id).

**Behaviour:**
- List default `status = 'unresolved'`; `q` ILIKE on reference, account_email, reply_email; order `CASE status WHEN 'open' THEN 0 WHEN 'answered' THEN 1 ELSE 2 END, last_message_at DESC`; `emailFailed = last_email_error IS NOT NULL`.
- Detail: `account` read live from `users` by `user_id`; staff messages carry the admin's `display_name` as `staffName`.
- Reply: insert staff message, status `answered` (or `closed` + `closed_at = now` if `close`), send `replyEmail` to `reply_email` with a link — **the service cannot rebuild the link from the hash**, so every outgoing e-mail after creation issues a fresh token (store new hash) — this also implements "resend rotates". Apply the same failure handling as Task 5.
- Close: `closed`, `closed_at = now`. Reopen: `open`, `closed_at = null`. Resend: new token, re-send latest staff reply (or the confirmation if none).
- Each emits StaffAction per Global Constraints.

> Note for implementer: rotating the token on each reply means older reply e-mails' links stop working once a newer reply is sent; the newest e-mail always works. This is the accepted consequence of storing only hashes.

- [ ] **Step 1: Write failing int tests:**
  - `TC-M1-113 admins see requests, open first`: three tickets (open, answered, closed) → default list has 2, open first; `?status=closed` has 1; `?q=<reference>` finds one.
  - `TC-M1-114 an admin reply e-mails the student and marks it answered`: reply → detail `status === 'answered'`, messages last `{ author: 'staff', staffName: <admin display name> }`; FakeEmail last `to` = reply e-mail, subject `StudySpot support replied to <ref>`; the new link's thread shows the reply with no staffName.
  - `Send and close` → `closed`; reopen → `open`; student message on closed (within 30 days) → `open`.
  - `resend rotates the token`: old link → 404, new link from the resent e-mail → 200.
  - detail of a suspended student's ticket → `account.suspended === true`; after `POST /staff/accounts/:id/reactivate` → `false`.
  - moderator staff token → 403; app access token → 401.
  - audit: after reply, `audit_log` has row `action = 'support.replied'`, `target = reference`, and `details::text` does not contain the reply text.
  - e-mail failure on reply (`failNext()`) → 200, `lastEmailError` non-null; resend then clears it.
- [ ] **Step 2: Run** `npm run test:int -- support` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `npm test`, lint, deps:check PASS.
- [ ] **Step 5:** TC rows, openapi, commit `Staff support API: list, read, reply, close, reopen, resend`.

### Task 7: Private reply page `/support`

**Files:**
- Create: `backend/support/index.html`, `backend/support/support.js`, `backend/support/support.css` (model on `backend/coupon/*`: no inline script, same look)
- Modify: `backend/src/main.ts:30-35` — `useStaticAssets(join(__dirname, '..', 'support'), { prefix: '/support' })`, next to `/coupon`
- Test: `backend/test/int/staff-console.int-spec.ts` (or `support.int-spec.ts`)

**Behaviour:** read `t` from `location.hash`; if not `/^[A-Za-z0-9_-]{22}$/` show `"This link isn't valid. Send a new request from the StudySpot app."`; else `GET /api/v1/support/by-token/<t>`; render reference, status badge (Open / Answered / Closed), messages labelled `You` / `StudySpot support` with times, reply textarea (maxlength 2000, counter) + Send; on send POST then re-render; show backend `message` on errors (404 → invalid-link text, 429 → its message). Reload on `hashchange`. All text via `textContent`.

- [ ] **Step 1: Write failing int test** `TC-M1-115 the support page is served with no inline script`: `GET /support/` → 200, `text/html`, contains `support.js`, no `<script>` without `src`; `GET /support/support.js` → 200.
- [ ] **Step 2: Run** — FAIL (404).
- [ ] **Step 3: Implement** page + static mount.
- [ ] **Step 4: Run** — PASS. **Manual check:** `npm run start:dev`, create a ticket via curl, copy the dev-log link, open it, reply, confirm the reply appears; try `#t=bad`.
- [ ] **Step 5:** TC row, commit `Private support page for following a request`.

### Task 8: Staff Console "Support" page

**Files:**
- Create: `backend/console/pages/support.js` — `registerPage({ id: 'support', title: 'Support', story: 'SUP', roles: ['admin'], render })`
- Modify: `backend/console/index.html` — add `<script src="pages/support.js">` with the other pages, before `boot.js`
- Test: `backend/test/int/staff-console.int-spec.ts` (served-file check) + manual

**Behaviour** (spec §4.4; follow `pages/accounts.js` structure — `notice`/`error` boxes, `api()`, `h()`, `formatDateTime`):
- Filters: status select (`unresolved` "Open and answered" default, `open`, `answered`, `closed`, `all` "All"), topic select (with "Every topic"), search (300 ms debounce).
- Table columns: Reference, Topic, Account e-mail (+ hint with reply e-mail when different), Status, Last message (+ "awaiting you" when `lastAuthor === 'requester'` and not closed), ⚠ when `emailFailed`. Row click → detail.
- Detail: header; account panel with the exact copy from spec §4.4 (`"Sent while signed in to this account."` vs `"The requester has not proven they own this account. Check before reactivating."`; `"No StudySpot account uses this e-mail."`); **Reactivate account** (confirm → `POST /staff/accounts/:id/reactivate` → reload detail) only if `account.suspended`; conversation; reply textarea maxlength 4000; buttons **Send reply**, **Send and close**, **Close**/**Reopen**, **Resend e-mail** (only if `lastEmailError`, which is shown); **Back to list**.

- [ ] **Step 1: Write failing int test** `TC-M1-116 the Support console page is served`: `GET /console/pages/support.js` → 200; `GET /console/` contains `pages/support.js`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS. **Manual check** (use the `run` skill or a browser): admin sees Support in the nav, moderator doesn't; reply, close, reopen, reactivate from a suspended-student ticket; a message containing `<b>x</b>` shows literally.
- [ ] **Step 5:** TC row, commit `Staff Console Support page`.

### Task 9: App — API, model, repository, mock

**Files:**
- Create: `app/lib/core/models/support.dart`
- Modify: `app/lib/core/api/api_client.dart` — add method + `onAccountSuspended`
- Modify: `app/lib/core/api/dio_api_client.dart` — implement; in `_send`, before the 401 branch: `if (error.reason == 'ACCOUNT_SUSPENDED' && !isAuthCall) onAccountSuspended?.call();`
- Modify: `app/lib/core/api/mock_api_client.dart`
- Create: `app/lib/features/support/repository.dart`
- Test: `app/test/features/support/support_repository_test.dart`, `app/test/core/token_refresh_test.dart` (add case)

**Interfaces — Produces:**
```dart
enum SupportTopic {
  accountSuspended('account_suspended', 'My account was suspended'),
  signIn('sign_in', "I can't sign in"),
  other('other', 'Something else');
  const SupportTopic(this.wire, this.label);
  final String wire; final String label;
  static SupportTopic fromWire(String? v); // unknown/null -> other
}
// ApiClient
void Function()? onAccountSuspended;
Future<String> createSupportTicket({required SupportTopic topic, required String accountEmail,
    required String replyEmail, required String message}); // returns reference
// MockApiClient
final Set<String> suspendedEmails = {};            // login with one -> suspended ApiError
final List<Map<String, String>> supportTickets = []; // recorded requests
// SupportRepository(ApiClient api)
Future<String> send({required SupportTopic topic, required String accountEmail, required String replyEmail, required String message});
```
Mock suspended error: `ApiError(code: 'NOT_ALLOWED', statusCode: 403, message: 'This account has been suspended. Contact support if you think this is a mistake.', reason: 'ACCOUNT_SUSPENDED')`. Mock ticket reference `'SUP-MOCK' + two digits` (incrementing from 01); mock enforces 1–2000 message length with `INVALID_INPUT` + `fieldErrors['message']`.

- [ ] **Step 1: Write failing tests:** repository `send` returns `'SUP-MOCK01'` and the mock recorded `{topic: 'account_suspended', accountEmail, replyEmail, message}`; mock `login` for a `suspendedEmails` address throws with `reason == 'ACCOUNT_SUSPENDED'`; Dio client (pattern of `token_refresh_test.dart`) receiving 403 `{code:'NOT_ALLOWED', details:{reason:'ACCOUNT_SUSPENDED'}}` on a protected call invokes `onAccountSuspended` once and does not try a refresh.
- [ ] **Step 2: Run** `cd app && flutter test test/features/support test/core/token_refresh_test.dart` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `flutter analyze` clean.
- [ ] **Step 5:** TC rows, commit `App: support API client, model and repository`.

### Task 10: App — Contact support screen

**Files:**
- Create: `app/lib/features/support/contact_support_view_model.dart`, `app/lib/features/support/contact_support_view.dart`
- Modify: `app/lib/core/routing/router.dart` — `GoRoute(path: '/support', builder: … readable(ContactSupportView(topic: SupportTopic.fromWire(qp['topic']), email: qp['email']), formMaxWidth))`
- Test: `app/test/features/support/contact_support_test.dart`, `app/test/core/router_test.dart`

**Interfaces — Produces:**
```dart
class ContactSupportViewModel extends ViewModel {
  ContactSupportViewModel(SupportRepository repo, {SupportTopic topic = SupportTopic.other,
      String? accountEmail, bool accountEmailLocked = false});
  SupportTopic topic; String accountEmail; String replyEmail; String message;
  final bool accountEmailLocked;
  final Map<String, String> errors; String? generalError; bool busy; String? sentReference;
  void setTopic(SupportTopic t); void setAccountEmail(String v); // also sets replyEmail until it's edited
  void setReplyEmail(String v); void setMessage(String v);
  bool get canSubmit; Future<bool> submit();
}
```
View: when the session is signed in, `accountEmail = session.user.email`, `accountEmailLocked = true`. Field keys: `support_topic`, `support_account_email`, `support_reply_email`, `support_message`, `support_send`, `support_done`. Reply-email hint: `"We'll send a private link here. Use an inbox you can open."` Message counter `n/2000`. Success copy: `"Request $ref sent. Check $replyEmail for a link to follow your request."` + Done (`context.pop()` or `/welcome`/`/home` if nothing to pop). Errors via `AuthValidators.email` per field; `generalError` from `ApiError.message`; `fieldErrors` mapped onto fields.

- [ ] **Step 1: Write failing tests:**
  - VM: reply e-mail follows account e-mail (`setAccountEmail('a@x.com')` → `replyEmail == 'a@x.com'`), stops after `setReplyEmail('real@gmail.com')` then `setAccountEmail('b@x.com')` → reply stays `real@gmail.com`.
  - VM: invalid reply e-mail → `errors['replyEmail']` set, repository not called; empty message → `errors['message']`.
  - VM: success sets `sentReference == 'SUP-MOCK01'`; a `RATE_LIMITED` ApiError → `generalError` = its message.
  - Widget `TC-M1-117 a signed-out student sends a support request`: pump `/support?topic=account_suspended&email=ali@aucegypt.edu` signed out (onboarding flags set) → topic shows "My account was suspended", both e-mail fields prefilled; change reply e-mail; type message; tap Send → success text contains `SUP-MOCK01` and the reply e-mail.
  - Widget: signed in → account e-mail field is read-only with the user's e-mail.
  - Router: signed out, onboarding done, `/support` is not redirected.
- [ ] **Step 2: Run** `flutter test test/features/support test/core/router_test.dart` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `flutter analyze` clean.
- [ ] **Step 5:** TC rows, commit `App: Contact support screen`.

### Task 11: App — ways in (sign-in, Account, suspended mid-session)

**Files:**
- Modify: `app/lib/features/auth/sign_in_view_model.dart` — `bool suspended = false;` set in `_run` when `e.reason == 'ACCOUNT_SUSPENDED'`, cleared at `submit()` start; constructor accepts `bool suspendedNotice = false` which initialises `suspended`
- Modify: `app/lib/features/auth/sign_in_view.dart` — under the error (and under the expired banner when `suspended`): `OutlinedButton(key: Key('signin_contact_support'), 'Contact support')` → `context.push('/support?topic=account_suspended&email=${Uri.encodeComponent(vm.email)}')`; always a `TextButton(key: Key('signin_need_help'), 'Need help? Contact support')` → `/support?topic=sign_in&email=…`
- Modify: `app/lib/core/auth/session.dart` — wire `api.onAccountSuspended = handleSuspended`; `void handleSuspended()` = like `handleExpired` but `expiredMessage = 'This account has been suspended. Contact support if you think this is a mistake.'` and `bool expiredBecauseSuspended = true` (reset in `signIn`); keep `lastEmail = user?.email` before clearing so sign-in can prefill
- Modify: `app/lib/features/auth/account_view.dart` — `ListTile(key: Key('account_support'), leading: Icon(Icons.support_agent), title: Text('Contact support'), onTap: () => context.push('/support?topic=other'))` before the sign-out divider
- Test: `app/test/features/auth/auth_view_models_test.dart`, `app/test/features/support/support_entry_test.dart`

- [ ] **Step 1: Write failing tests:**
  - VM: suspended ApiError → `suspended == true`, `generalError` = suspended text; wrong-password (401) → `suspended == false`.
  - Widget `TC-M1-118 a suspended student goes from sign-in to Contact support`: mock with `suspendedEmails = {'ali@aucegypt.edu'}`; sign in → suspended text and `signin_contact_support` visible; tap → Contact support screen with topic "My account was suspended" and e-mail prefilled.
  - Widget: a wrong password does not show `signin_contact_support`; `signin_need_help` always visible.
  - Widget: signed in, Account → `account_support` opens `/support` with the account e-mail locked.
  - Session: `handleSuspended()` signs out, sets the suspended message and flag; the sign-in screen then shows `signin_contact_support`.
- [ ] **Step 2: Run** `flutter test test/features/auth test/features/support` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; full `flutter test` and `flutter analyze` PASS.
- [ ] **Step 5:** TC rows, `npm run test:matrix`, commit `App: reach Contact support from sign-in, Account and a suspension`.

### Task 12: End-to-end check

- [ ] **Step 1:** `cd backend && npm test && npm run test:int && npm run lint && npm run deps:check`; `cd app && flutter test && flutter analyze` — all PASS.
- [ ] **Step 2:** Run the whole flow once against a local backend (`run` skill): suspend a student in the console → app sign-in shows Contact support → send with a different reply e-mail → dev-log link opens the page → admin replies in console → new link shows reply → student replies → admin reactivates → student signs in.
- [ ] **Step 3:** Fix anything found (with a test), commit.
