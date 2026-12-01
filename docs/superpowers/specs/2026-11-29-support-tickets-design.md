# Support tickets — design

Date: 2026-11-29 · Status: implemented on main (PR #52); see current SDS Section 14

## 1. Why

A student whose account is suspended gets "This account has been suspended. Contact
support if you think this is a mistake." at sign-in (`backend/src/modules/accounts/auth.service.ts:38`),
but StudySpot offers no way to contact support. This feature adds one: students send a
support request, administrators read and answer it in the Staff Console, and the
conversation continues by e-mail link.

The main case is a suspended student, who **cannot sign in**. So sending a request,
reading replies and answering must all work while signed out.

## 2. Goals, non-goals, anti-goals

**Goals**
- A suspended student can go straight from the sign-in error to a support request in one tap.
- Anyone can send a request from the sign-in page, and signed-in students can send one from the Account page.
- Administrators see every request in the Staff Console, read the conversation, reply,
  close or reopen it, and reactivate a suspended account from the ticket.
- Replies reach the student at an e-mail address **they choose**, which may differ from
  the account's e-mail. Many test accounts use made-up addresses (decided by the user).
- The student reads the conversation and replies through a private link, with no sign-in.

**Non-goals:** attachments, live chat, push or e-mail alerts to staff about new tickets,
assigning tickets to particular admins, SLAs or priorities, moderator access, deleting tickets.

**Anti-goals (count as failure even if everything else works)**
- The form or its responses reveal whether an e-mail has a StudySpot account.
- One ticket's link shows any other ticket or any account data.
- Admins are led to think the requester owns the account they named, which they have
  not proven.
- The secret link ends up in server logs or the security log.

## 3. Approaches

**How replies reach the student** (the user picked A)
- **A. E-mail plus a private link to a web page served by the backend.** The student
  reads the conversation and replies there. Chosen.
- B. E-mail only, with follow-ups as new tickets. Rejected: conversations get split across tickets.
- C. Check inside the app with e-mail and reference. Rejected: that pair is a weak
  password, and making it safer needs a one-time code.

**Where the private page lives** (Claude's call, not questioned)
- **Static page under `backend/support/`, served like `backend/coupon/`.** Chosen.
  Works from any mail client and any device, and follows a pattern the codebase already uses.
- Flutter screen opened by deep link. Rejected: needs deep-link setup on every platform,
  and fails for someone without the app.

## 4. What gets built

### 4.1 Data (new migration `…-SupportTickets.ts`, entities in `support.entities.ts`)

`support_tickets`
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| reference | varchar(10) unique | `SUP-` + 6 characters from an alphabet without look-alikes (e.g. `SUP-7K4Q2M`); shown to people |
| topic | enum `support_topic`: `account_suspended`, `sign_in`, `other` | |
| account_email | varchar(254) | e-mail of the account the ticket is about, lower-cased, as the requester typed it |
| user_id | uuid null, FK users ON DELETE SET NULL | set when account_email matches an account when the ticket is created |
| reply_email | varchar(254) | where the e-mails go |
| status | enum `support_status`: `open`, `answered`, `closed` | |
| access_token_hash | varchar(128) unique | SHA-256 of the link token, the same scheme as coupon activation |
| sent_signed_in | boolean default false | true when the request came with a valid app access token for the account it names (4.3) |
| closed_at | timestamptz null | set on close, cleared on reopen; drives link expiry |
| last_email_error | varchar(255) null | set when the last e-mail failed, cleared when one succeeds |
| created_at, updated_at | timestamptz | |
| last_message_at | timestamptz | used to sort the list |

Indexes: (status, last_message_at desc), (reply_email), (account_email).

`support_messages`
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| ticket_id | uuid FK → support_tickets ON DELETE CASCADE | |
| author | enum `support_author`: `requester`, `staff` | |
| staff_user_id | uuid null FK users ON DELETE SET NULL | who replied, for staff messages |
| body | text | requester 1–2000 characters, staff 1–4000, trimmed |
| created_at | timestamptz | |

Index: (ticket_id, created_at), for loading a conversation in order.

### 4.2 Statuses

```
           student sends ──► open ◄── admin "Reopen" / student replies on page
                              │  ▲
              admin replies   ▼  │ student replies on page
                           answered
                              │
                admin "Close" (from open or answered) ──► closed
```
- A new ticket is `open`. An admin reply makes it `answered`. A student reply makes it `open` again.
- A **closed** ticket's page still shows the conversation. The student may still reply,
  and that reopens the ticket (Claude's call: friendlier than "open a new request",
  and the rate limits keep it in check).

### 4.3 Backend: new `support` module (`backend/src/modules/support/`)

Contract `ISupport` in `backend/src/contracts/`, following the existing contract/token pattern.

**Public routes** (no sign-in; no StudySpot data in the responses)
- `POST /api/v1/support/tickets`: body `{ topic, accountEmail, replyEmail, message }`.
  An optional `Authorization: Bearer <app access token>` is accepted (the route stays
  public). If the token is valid, the account e-mail is forced to the signed-in
  account's e-mail, `user_id` is set to it, and `sent_signed_in = true`. An invalid or
  expired token is ignored: the ticket is treated as signed out, never refused, because a
  suspended user's token fails anyway.
  Validates the e-mails and lengths. Looks up account_email without telling the caller
  the result. Generates the reference and a 16-byte random token (base64url, 22
  characters, like the coupon token) and stores only the hash. Creates the ticket and
  the first `requester` message. Sends the confirmation e-mail (4.5). Returns
  `201 { reference }` whether or not the account exists.
  - Rate limits: `@Throttle` at 5 requests per 10 minutes per IP; at most 3 open or
    answered tickets per reply_email (else `RATE_LIMITED`, "You already have open
    requests; reply to one of those from the link we e-mailed you"). The cap uses only
    the requester's own reply address, so it reveals nothing about accounts.
  - If the e-mail fails, the ticket is still created (the reference is shown) and
    `last_email_error` is set. The Console can resend (4.4).
- `GET /api/v1/support/by-token/:token`: returns
  `{ reference, topic, status, createdAt, messages: [{ author: 'requester'|'staff', body, createdAt }] }`.
  It contains no staff names, no account data and neither e-mail address. An unknown token gives `NOT_FOUND`.
- `POST /api/v1/support/by-token/:token/messages`: body `{ message }`. Appends a
  requester message and sets status to `open`. Throttled at 10 per 10 minutes per IP.

The token sits in the path, as with `/coupons/by-token/:token`. **The request logger
does not redact paths today** (`common/logging/logging.module.ts:31-37` logs the full
`req.url`), so coupon and receipt tokens already reach the logs. Add one URL serializer
that replaces the token segment in `/support/by-token/…`, `/coupons/by-token/…` and
`/receipt/…` with `[redacted]`, and test it. (This fixes the existing coupon/receipt leak
in passing; it's one function.)

**Link lifetime:** the link works while the ticket is open or answered, and for 30 days
after it is closed (checked against `closed_at`). After that the by-token routes answer
`NOT_FOUND` with the "isn't valid" message. **Resend e-mail** issues a new token and,
once the e-mail went out, replaces the stored hash, so the old link stops working. That
gives admins a way to cut off a link that went to the wrong inbox. Like a reply, a resend
whose e-mail fails keeps the old hash (the old link keeps working) and records
`last_email_error`.

**Staff routes** (`@StaffOnly('admin')`, controller in `support` or `admin`, builder's choice)
- `GET /api/v1/staff/support/tickets?status=&topic=&q=&limit=` (q matches reference,
  account_email or reply_email, ILIKE). Open first, then answered, then closed; inside
  each group, newest `last_message_at` first. Max 200. Each row has reference, topic,
  status, accountEmail, replyEmail, messageCount, lastMessageAt, lastAuthor, emailFailed.
- `GET /api/v1/staff/support/tickets/:id`: the ticket, all messages (staff messages
  with the replying admin's display name), and `account`: `null` if no match, otherwise
  `{ id, displayName, email, role, suspended, createdAt }`, read live (not as stored at creation).
- `POST /api/v1/staff/support/tickets/:id/replies`: body `{ message, close?: boolean }`.
  Adds a staff message, sets `answered` (or `closed` if `close`), and e-mails the
  student. If the e-mail fails, the reply is still saved, `last_email_error` is set, and
  the response says so.
- `POST /api/v1/staff/support/tickets/:id/close` and `/reopen`.
- `POST /api/v1/staff/support/tickets/:id/resend-email`: sends a fresh e-mail with the
  latest staff reply (or the confirmation, if there is no reply yet).
- Reactivation uses the existing `POST /staff/accounts/:id/reactivate`. Nothing new is needed.

Each staff action emits the existing `StaffAction` event, so it appears in the Security
log: `support.replied`, `support.closed`, `support.reopened`, `support.email_resent`,
with target = reference and details `{ ticketId }`. Message text never goes in the audit log.

**Suspended-account error tagged with a reason:** extend `AppError.notAllowed(message, details?)`
(the constructor already takes details) and send `{ reason: 'ACCOUNT_SUSPENDED' }` from
both `notAllowed(SUSPENDED)` throws in `auth.service.ts`: sign-in (line 125) and
`verifyAccessToken` (line 182, the 403 that every protected call gets once the account
is suspended). Refresh keeps its current `401 SESSION_ENDED` and is not changed. The
app's `ApiError.reason` already reads `details.reason`. The staff sign-in message is left unchanged.

**OpenAPI:** add every new route and schema to `contracts/openapi.yaml`, and document the new `reason` value.

### 4.4 Staff Console: `backend/console/pages/support.js`

Registered as `{ id: 'support', title: 'Support', roles: ['admin'] }`, with a `<script>`
tag in `console/index.html`. All user-supplied text goes in with `textContent` or `h()`
and is never rendered as HTML, like accounts.js.

- **List:** filters for status (default "Open and answered") and topic, plus a search
  box. A table shows reference, topic, account e-mail, reply e-mail (only when it
  differs), status badge, last message time and "awaiting you" when the student wrote
  last. There is a warning marker when the last e-mail failed. Clicking a row opens the
  detail on the same page.
- **Detail:**
  - Header: reference, topic, status, created time.
  - **Account panel:** if there's a match, display name, e-mail, role, and Active or
    Suspended, with a link to the Accounts page. If not, "No StudySpot account uses this
    e-mail." If `sent_signed_in`, it shows *"Sent while signed in to this account."*
    Otherwise it shows *"The requester has not proven they own this account. Check
    before reactivating."* Suspended users can't sign in, so their appeals always show
    the warning. If the ticket's reply e-mail differs from the account e-mail, both are shown.
  - **Reactivate account** button, shown only when the matched account is suspended.
    It asks for confirmation, then calls the existing endpoint and refreshes the panel.
  - Conversation in time order, labelled "Student" or "<admin name>".
  - Reply box (max 4000) with **Send reply** and **Send and close** buttons. Close or
    Reopen depending on status. **Resend e-mail** when the last e-mail failed. The text
    from `last_email_error` is shown.

### 4.5 E-mails (through the existing `IEmail`; `FakeEmailAdapter` in dev logs them)

Sent to reply_email, plain text plus simple HTML, with link `{PUBLIC_BASE_URL}/support/#t=<token>`.
Use whatever base-URL setting the coupon e-mail already uses.
- **Confirmation:** "We got your request SUP-XXXXXX. We'll reply to this address.
  Open your request: <link>". It does not repeat the message, so the form can't be used
  to send arbitrary text to any address.
- **Reply:** "StudySpot support replied to SUP-XXXXXX", with the reply text and the link.
  Students don't get e-mails about their own replies.
- The e-mails never say whether an account exists.
- **Provider selection:** Brevo is the only supported external provider. It is selected when `BREVO_API_KEY` and `BREVO_FROM_EMAIL` are both set. If either is missing, `FakeEmailAdapter` records mail for development/tests and sends nothing externally. No alternate provider or fallback is supported. Provider failure is saved on the ticket; an admin may resend. See SDS v0.5 Section 14.5.
  `FakeEmailAdapter` currently logs only the subject (`email-adapter.module.ts:72-73`).
  For local work, when `NODE_ENV !== 'production'` the support module logs the support
  link at debug level so a developer can open it. In production the token never reaches
  any log. Tests read the link from `FakeEmailAdapter.sent`.

### 4.6 Private page: `backend/support/` (`index.html`, `support.js`, `support.css`)

Served at `/support` with `useStaticAssets` in `main.ts`, like `/coupon`. It reads `t`
from `location.hash`, checks that it is 22 base64url characters, and calls the by-token
routes. It shows the reference, a status badge and the conversation ("You" / "StudySpot
support"), with a reply box under it (max 2000). If the link is bad or unknown it says
"This link isn't valid. Send a new request from the StudySpot app." It reloads on
`hashchange`, like the coupon page. Visually it matches the coupon page.

### 4.7 Flutter app

- **Route** `/support` (`features/support/`: `contact_support_view.dart`, view model,
  repository), reachable signed in or out. The router is a deny-list
  (`router.dart:29-40`), so `/support` is already public. Make sure the first-launch
  onboarding redirect (`router.dart:261-273`) doesn't bounce a visitor away from
  `/support` once they've reached sign-in. It
  accepts optional `topic` and `email` (query parameters or `extra`).
- **Form:** topic (segmented or dropdown: "My account was suspended" / "I can't sign in"
  / "Something else"), *Account e-mail*, *E-mail for replies* (starts as the account
  e-mail and keeps following it until the student edits it; hint: "We'll send a private
  link here. Use an inbox you can open."), and *Message* (2000 max, with a counter).
  Uses the existing `validators.dart` for e-mail checks. Send validates on tap and
  shows field errors.
- **Success:** "Request SUP-XXXXXX sent. Check <reply e-mail> for a link to follow your
  request." A Done button goes back.
- **Errors:** `RATE_LIMITED` and network errors are shown with the backend's message
  under the form, using the existing error style.
- **Ways in:**
  1. Sign-in: when `ApiError.reason == 'ACCOUNT_SUSPENDED'`, show a **Contact support**
     button under the error. It opens `/support?topic=account_suspended&email=<typed email>`.
  2. Sign-in page: a "Need help? Contact support" text link (topic `sign_in`, e-mail prefilled if typed).
  3. Account page: a "Contact support" tile (topic `other`, account e-mail = the
     signed-in e-mail, made read-only). The repository sends the access token, so the
     ticket is marked `sent_signed_in`.
  4. **Suspended while signed in:** today `DioApiClient._send` only reacts to 401
     (`dio_api_client.dart:61-71`), so a user suspended mid-session stays "signed in"
     and every call fails with 403. Change it so a 403 with reason `ACCOUNT_SUSPENDED`
     clears the session (like the 401 path) and goes to sign-in. The sign-in screen then
     shows the suspended message and the Contact support button, with the e-mail prefilled.
- **`ApiClient`:** add `createSupportTicket(...)` to the interface, `DioApiClient` and
  `MockApiClient` (the mock returns a made-up reference and enforces the same
  validation). The mock's sign-in should be able to simulate a suspended account for tests.

## 5. Tests

- **Backend unit:** reference and token generation (format, uniqueness retry); status
  transitions; the reply-email cap; the suspended error carries the reason.
- **Backend e2e** (existing `test/e2e` setup with the fake e-mail): create a ticket with
  an unknown and a known e-mail and get the same response; a confirmation e-mail goes to
  reply_email with a working link; by-token read and reply; a bad token gives 404; admin
  list, detail and reply send an e-mail and set status; close and reopen; resend; a
  non-admin staff token gets 403; an app token gets 401; audit rows are written without message text.
- **Flutter:** view model (validation, the reply e-mail following the account e-mail,
  success, rate-limit error); sign-in shows Contact support only for `ACCOUNT_SUSPENDED`; router allows `/support` signed out.
- **Docs:** add rows to `docs/testing/test-cases.csv` and the traceability matrix if
  they track new features (follow how earlier features were added).

## 6. Left to the builder

- Exact file split inside the module and whether the staff controller sits in `support` or `admin`.
- Widget choices on the Flutter form and the console layout, within the existing styles.
- E-mail wording beyond the facts listed in 4.5.

## 7. Claude's calls (please check)

1. Student replies on a closed ticket reopen it.
2. The page shows replies as "StudySpot support", without the admin's name. Admins see names in the Console.
3. Limits: 5 new tickets per 10 minutes per IP, 3 unresolved tickets per reply e-mail, 2000-character student messages, 4000-character staff messages.
4. The link works while the ticket is unresolved and for 30 days after it's closed. "Resend e-mail" issues a new link and turns off the old one.
5. Admins only, matching your wording. Moderators don't get the Support page.
6. Every new ticket uses the same reference format, `SUP-` + 6 characters.
7. Tickets sent from the Account page (signed in) are marked "Sent while signed in", so admins can trust those more.
8. A user suspended mid-session is signed out at their next request and sent to sign-in, where the Contact support button appears.
9. The request logger will hide tokens in support, coupon and receipt URLs. Coupon and receipt tokens are logged in full today.
10. In local development (with no configured external e-mail provider), the support link is printed to the server log so you can test the flow. Production never logs it.
