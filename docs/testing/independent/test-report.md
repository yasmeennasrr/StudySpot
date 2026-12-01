# StudySpot — Independent Test Report

2026-12-01 · Independent tester · Copy of the shared report doc

## Summary

I ran 195 independent test cases against the StudySpot backend at repo `main` (commit 28a6c32, 2026-12-01). 187 passed and 8 failed. The 8 failures point to 6 code defects, and 5 of them break a binding SRS requirement. Reading the code turned up 4 more defects that a test can't trigger from outside the system. The static review also found 21 problems in SRS v0.7 and SDS v0.5, mostly contradictions between the two documents.

| Run | Cases | Pass | Fail |
| --- | ---: | ---: | ---: |
| Unit level: team's real rule code, run with Node's test runner | 86 | 83 | 3 |
| Black-box API: local backend on a tester's Mac, via a browser | 109 | 104 | 5 |
| **Total** | **195** | **187** | **8** |

Top defects (detail in Defects):

1. **RT-020:** a small venue with 5 present users shows **Moderate**. The SRS says High starts at 5. The code uses 6, and the team's own test case (TC-M4-09) checks for 6, so it encodes the same mistake.
2. **QR-013:** a receipt code still works after its venue API key is revoked, and it still earns points.
3. **FR-029:** a review a Moderator removed comes back as soon as its author re-submits it, and it does not return to the moderation queue.
4. **FR-004:** after sign-out, the old access token keeps working for up to 15 minutes.
5. **EIR-015:** a slow AI call that succeeds after the breaker opens closes the breaker early.
6. **FR-038 (code review):** suspension is enforced everywhere except the public coupon-activation link.

## Approach

I tested as an outsider: I started from SRS v0.7 and SDS v0.5 in `docs/specs/` and checked the code and the running system against them. I did not use the team's own test sheet as the oracle.

| Activity | Kind | Where it ran | What it covered |
| --- | --- | --- | --- |
| Document review | Static | Cloud sandbox | SRS v0.7 against SDS v0.5, README and code comments; consistency, ambiguity and testability |
| Code review | Static | Cloud sandbox | Conditions, presence, rewards, QR codes, auth, admin, reviews, support, circuit breaker, search, app labels |
| Traceability check | Static | Cloud sandbox | Every SRS requirement ID against `docs/testing/test-cases.csv` |
| Unit tests on the team's rule files | Dynamic | Node 22 test runner, no npm packages | `condition-rules`, `condition-resolver`, `rewards.rules`, `support.rules`, `password-rules`, `circuit-breaker`, `isOpenNow` |
| Black-box API tests | Dynamic | `npm run dev` on a Mac (localhost:3000), driven from a browser | Accounts, search, details, surveys, QR, crowd, rewards, coupons, reviews and moderation, staff and config, suspension, support, StudyMatch |

**Why I wrote new test cases.** The existing 418 cases were written by the developers while they built each feature. A test written by the developer who wrote the code shares that developer's reading of the requirement. RT-020 shows the risk: TC-M4-09 checks that a small venue reaches High at 6 users, which matches the code but not the SRS (5+). The new cases come straight from the SRS/SDS wording, so they catch mistakes like that.

**Techniques:** boundary value analysis (59/60/61 min, 23h59/24h/24h01, 4/5 users, 99/100/5000/5001 m, 7/8 and 128/129 password characters, 2000/2001 message characters), equivalence partitioning (valid and invalid enums, tokens, roles), state-transition testing (receipt code unused → scanned → used/expired, coupon issued → active → expired, breaker closed → open → half-open), use-case testing (UC-09, UC-13, UC-14, UC-21) and error guessing (wildcards in search, revoked keys, re-submitting removed content, a slow call after the breaker opens).

Test data: test accounts named `t_<run>_…@studyspot.test`, plus the seeded local staff accounts `admin@` and `mod@studyspot.test`. API keys for two seeded venues (Bab El-Louq, Nile Corner) were issued and revoked. The venue radius was put back to 50 m after the configuration tests.

## Defects

Six defects were confirmed by a failing test (D-01 to D-06), and four more were found by reading the code (D-07 to D-10). Severity: High = a binding requirement is broken in a normal flow; Medium = broken in an edge case or the abuse path; Low = latent or cosmetic. All are recorded in SRS v0.8 Section 8.6. No code was changed by this review.

| ID | Sev. | Requirement | What happens | Evidence | Where in code |
| --- | --- | --- | --- | --- | --- |
| D-01 | High | RT-020 | A small venue with 5 present users shows crowd **Moderate**; SRS says Small High = 5+. Affects 6 of the 40 seed venues. | TC-IND-C01 (unit), TC-BB-C03 (live: Nile Corner, 5 receipt scans → level 2). TC-M4-09 asserts the wrong value. | `condition-rules.ts` line 34: `small: { moderate: 3, high: 6 }` → should be `high: 5` |
| D-02 | High | QR-013 | A code created before its venue's API key was revoked can still be scanned and earns points (10 pts in the test). Re-issuing a key also revokes the old one, so this hits every key rotation. | TC-BB-Q10, TC-BB-Q11 | `receipt-codes.service.ts` `scan()` and `submitSurvey()` join only `venues.active`, never `venue_api_keys.revoked_at` (codes store `api_key_id`) |
| D-03 | High | FR-029, OD-24 | An author re-submits a review a Moderator removed and it is public again, with its reports deleted, so it never re-enters the moderation queue. | TC-BB-M07 | `reviews.service.ts` `write()`: upsert sets `removed_at = NULL` and deletes `review_reports` |
| D-04 | Medium | FR-004, SEC-009 | After sign-out, the old access token still works on authenticated routes (GET /me → 200) until it expires (15 min). The refresh token is revoked correctly. | TC-BB-A11 | `auth.service.ts` `verifyAccessToken()` checks signature and user only, not the session |
| D-05 | Medium | EIR-015 | If a request that started before the breaker opened finishes successfully, `onSuccess()` closes the breaker at once instead of keeping it open 30 s and then sending one trial. This can happen under concurrent StudyMatch use. | TC-IND-B07 | `circuit-breaker.ts` `onSuccess()`: no check that state is `closed` or `half_open` before `move('closed')` |
| D-06 | Low | FR-013, FR-016 | A venue entered as open 00:00–00:00 (24 h) is reported **closed** all day, so the openNow filter drops it. No seed venue uses this today. | TC-IND-H04 | `venue-search.service.ts` `isOpenNow()`: `start === end` falls through both branches |
| D-07 | Medium | FR-038 | A suspended user can still activate a coupon via the public e-mail link. Every authenticated route correctly returns 403 (TC-BB-F09). | Code review | `rewards.service.ts` `activateByToken()` never checks `users.suspended` |
| D-08 | Medium | PRIV-006, RT-008 | A confirmed location visit counts the user as present for up to 2 h after their last sample (`presence.rawRetentionHours`), even if they revoke location permission. The 15-minute `presence.locationValidMinutes` setting exists but is never read. | Code review | `presence.service.ts` `isPresent()` / `countPresent()` |
| D-09 | Low | SEN-016, RT-008 | When a user turns presence prompts off, `reportLocation()` returns early, so their location never counts toward crowd and in-app surveys never earn points (rule 3 of SDS 6.6.5). SEN-016 says turning prompts off must not take away location use. | Code review | `presence.service.ts` line 48 |
| D-10 | Low | USE-004, AI-018 | StudyMatch card reasons read "Noise: Noisy now" with no estimate wording. Also, for "quiet place with good wifi" the reply opened "matching what you're looking for" and then listed two Noisy venues. | TC-BB-AI02 (observed live) | `ranking.ts` `reasonFor()`; StudyMatch system prompt |

Observations, not defects: invalid support requests count toward the 5-per-10-minute limit (the SRS doesn't say whether they should); USE-008 is weakest on validation errors such as "Validation failed (uuid is expected)", which doesn't say what to do next.

## SRS and SDS review

The documents mostly agree with each other, but 6 places contradict each other on behaviour a tester has to check. Those are listed first, then ambiguities, then editorial fixes. **Status:** all of them are fixed in SRS v0.8 and SDS v0.6 except R-06, R-10 and R-11. Those three are code or product decisions, so they are recorded in SRS v0.8 as deviations (8.6) and open decisions OD-31 and OD-32 (8.5). R-13 is fixed in `test-cases.csv`. No code was changed.

| ID | Type | Document(s) | Finding | Fix |
| --- | --- | --- | --- | --- |
| R-01 | Contradiction | SDS 12.3 UC-10 vs SRS CON-001, OD-27 | UC-10 says an in-app survey "earns no points [OD-27]"; the SRS and the code give 10 points per category. | Fixed in SDS v0.6 |
| R-02 | Contradiction | SDS 6.3 Presence, 6.6.1 vs SDS 14.6, SRS 8.4 | Location presence counts for 15 min in one place and for 2 h (`rawRetentionHours`) in the other. The code uses 2 h. | SDS v0.6 aligned to 2 h; decision OD-32 in SRS v0.8 |
| R-03 | Contradiction | SDS 10.1, SDS 2 vs SRS 2.4, OD-01, `app/pubspec.yaml` | SDS says the map uses the Google Maps SDK with a restricted client key. The SRS and the app use OpenStreetMap tiles via `flutter_map`. | Fixed in SDS v0.6 |
| R-04 | Contradiction | SDS 14.5 (StudyMatch) vs `.env.example`, `gemini-llm.adapter.ts` | SDS names the model `gemini-3.5-flash` (and "3.8-flash overloaded"); the code default is `gemini-3.5-flash-lite`. | Fixed in SDS v0.6 |
| R-05 | Contradiction | SRS 5.2 vs SRS 4 "Points by sprint" | S2 Must points: 44 in the sprint plan, 36 in the backlog table (36 matches the item list; 53+36+46+5 = 140). | Fixed in SRS v0.8 |
| R-06 | Contradiction | SRS RT-020 vs team test TC-M4-09 and code | Small venue High threshold 5+ in the SRS, 6 in the code and the test (see D-01). | SRS kept; recorded as D-01 |
| R-07 | Ambiguity | SRS FR-013 | It doesn't say whether filtering on a level means exactly that level or at least that level. | Fixed in SRS v0.8 (exact level, as built) |
| R-08 | Ambiguity | SDS 6.6.4 price score | "Up to 25 percent over budget scores 0.5" can't happen with price levels 1–4. | Fixed in SDS v0.6 |
| R-09 | Ambiguity | SRS FR-040 / RT-001 | Freshness can be set up to 1440 min = 24 h, so "X hours ago" can never show; ranges were not in the SRS. | Ranges and note added in SRS v0.8 |
| R-10 | Ambiguity | SRS FR-004 | "No longer accessible" doesn't say whether already-issued 15-minute access tokens must stop working (see D-04). | Open decision OD-31 |
| R-11 | Ambiguity | SRS PRIV-006 vs 8.4 | "Only while that user has granted location permission" can't be verified by the server once samples stop; the 2-hour lease contradicts it. | Open decision OD-32 |
| R-12 | Incomplete | SDS 12.3 UC-04 and 6.3 Conditions | They list Current / Historical / Unavailable and leave out "X hours ago". | Fixed in SDS v0.6 |
| R-13 | Traceability | SRS 8.2 SUP-001–010 vs test sheet | Support tests (TC-M1-106 onward) were traced to "SUP (support design 2026-11-29)", not SUP IDs. | Relabelled in test-cases.csv; matrix regenerated |
| R-14 | Wrong reference | SDS UC-13 alt 4a | It points to "(6.3)" for e-mail retry; the rule is in 6.6.9. | Fixed in SDS v0.6 |
| R-15 | Structure | SDS | Two "Section 14" headings; 14.3, 14.4 and 14.5 appeared twice. | As-built section renumbered to 15 in SDS v0.6 |
| R-16 | Stale | SDS 1.2; README | "New in v0.3"; README said "SRS v0.4; SDS v0.3". | Fixed |
| R-17 | Stale text | SRS 3.3 | Drafting note: "The targets were set in v0.2 and must be copied back in." | Removed in SRS v0.8 |
| R-18 | Editorial | SRS revision history | Rows out of order, 0.4 duplicated, 0.7 missing its author. | Fixed in SRS v0.8 |
| R-19 | Editorial | SRS 1.4, 2.2, FR-040 | "Last-Know Value"; unclosed quote; stray `.” .`; "the venue radius 50 meters" wording. | Fixed in SRS v0.8 |
| R-20 | Editorial | SRS 3.10 table | Empty row where SEN-003 was withdrawn. | Removed in SRS v0.8 |
| R-21 | Testability | SRS USE-002, PERF-006 | Both are Fail in the team's sheet (TC-M2-61, TC-M1-92) with no record in the SRS. | Recorded in SRS v0.8 8.6 (T-01, T-02) |

## Coverage gaps in the existing test sheet

Before this review, 50 of the 223 requirement IDs in SRS v0.7 were not traced by any row of `test-cases.csv` (ranges such as "RT-001 to RT-006" expanded). 10 of the 50 were the SUP IDs, tested but labelled wrongly (R-13, now fixed). That leaves 40 requirements with no traced test.

| Area | Requirements with no traced test | Covered by the new cases |
| --- | --- | --- |
| Conditions | RT-002, RT-003, RT-007, RT-010, RT-011, RT-013, RT-014, RT-019 | All except RT-002 |
| QR and rewards | QR-013, PERF-009, RWD-012 | QR-013 (fails), PERF-009 |
| Privacy | PRIV-002, PRIV-005, PRIV-006, PRIV-007, PRIV-010, PRIV-012, PRIV-015 | PRIV-007; PRIV-006 by review (D-08) |
| Location, sensors, notifications | SEN-012, SEN-013, SEN-014, SEN-015, SEN-016 | Review only (D-09); needs a real device |
| Interfaces | EIR-001, EIR-002, EIR-003, EIR-004, EIR-005, EIR-007, EIR-009 | None (device demonstration / inspection) |
| AI | AI-002, AI-006, AI-025, AI-027 | AI-025 (TC-IND-C15) |
| Venue info | FR-030, FR-031, FR-033 | None |
| Accounts and data | FR-008, SEC-006, USE-009 | None (FR-008 and USE-009 are Could/Later) |

In the team's sheet, 2 cases are Fail (TC-M2-61 usability, TC-M1-92 100-user load) and 13 are Not run, including the camera-to-survey deep-link flow (TC-M6-74 to TC-M6-80) and staff sign-in (TC-M1-101 to 104). The QR deep-link flow (QR-003 to QR-005, EIR-014) has not been verified on a device.

## Test case results

All 195 cases are in [`independent-test-cases.csv`](independent-test-cases.csv), with the same columns as `docs/testing/test-cases.csv`. The unit tests are in [`unit-tests/`](unit-tests/) (see its README to run them).

| Area | Cases | Pass | Fail | Failing cases |
| --- | ---: | ---: | ---: | --- |
| Conditions rules: thresholds, freshness, fallback, weighting (unit) | 45 | 44 | 1 | TC-IND-C01 (small, 5 users) |
| Rewards and coupon rules (unit) | 18 | 18 | 0 | — |
| Support, passwords, circuit breaker, opening hours (unit) | 23 | 21 | 2 | TC-IND-B07, TC-IND-H04 |
| Accounts and sessions (API) | 21 | 20 | 1 | TC-BB-A11 |
| Search, filters, details, performance (API) | 26 | 26 | 0 | — |
| QR receipt codes and crowd from presence (API) | 17 | 14 | 3 | TC-BB-C03, TC-BB-Q10, TC-BB-Q11 |
| Points, coupons, in-app surveys (API) | 13 | 13 | 0 | — |
| Reviews and moderation (API) | 7 | 6 | 1 | TC-BB-M07 |
| Staff, configuration, suspension (API) | 13 | 13 | 0 | — |
| Support tickets (API) | 7 | 7 | 0 | — |
| StudyMatch (API) | 5 | 5 | 0 | — |
| **Total** | **195** | **187** | **8** | |

The unit cases load the team's own source files unchanged. The only exception is `isOpenNow`, copied word for word into a stub because its file uses decorators. TC-BB-C01 passed, but the result doesn't prove anything: that venue was already High from a current survey. TC-BB-C02 and C03 repeat the check on a venue with no current survey.

## Limits

- The team's own suites (`npm run check`, `npm run test:int`, `flutter test`) were not run as part of this review.
- Not tested: the camera deep link (QR-003 to QR-005, EIR-014), permission prompts and background location, the microphone snippet on a device, push and Brevo e-mail delivery, 100-user load (PERF-006), and the live Render deployment.
- Performance numbers are local (Mac + local Postgres) and say nothing about Render's free tier or a cold start.
