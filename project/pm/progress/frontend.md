# Progress: frontend

Newest first. Format: date, Done, Next, Blocked.

## 2026-12-29 (Cursor) — SEC-31 review fixes

**Done**

- QA passed #151 at `9b47b69`; Security and Design requested changes. Merged `main` and fixed them.
- An ended session or lost access still deletes the door data, but now leaves a count-only "Check-ins
  missing" notice tied to the original user. New "You've been signed out" and "You no longer have
  access" screens, with the count also on `/signin`, `/organiser` and `/organiser/setup`.
- Only the API's own `not_signed_in` on `/api/me` wipes a phone. Failed uploads retry with backoff.
  An ended, empty download can't replace a good pack. The door choice is cleared on revocation.
- The sign-out dialog sends staff to the scanner to sync, and has the requested focus, Escape and
  description fixes. "Not valid" now meets 4.5:1. Added integration tests for `ownerUserId`.

**Next**

- Security and Design re-review of #151, and QA of the changes since `9b47b69`.
- Follow-up: warn at pack download when the session ends before the event. It needs the session's
  expiry in the API.

**Blocked**

- Nothing. Keeping recoverable check-ins after a session expires, and legacy unsynced scans deleted
  on upgrade, are decisions for tegs.

## 2026-12-29 (Cursor) — SEC-31 ready for review

**Done**

- Recorded DES-12 #150 as merged with Design and QA passes.
- SEC-31 #151: door data is cleared when the server reports a revoked session or removed access,
  `ownerUserId` is required on check-ins, a retried end time can't overwrite a later extension, and
  a redownloaded pack is kept when an end-time update overtakes it.
- Also fixed the owner metadata and pack-loading notes, the duplicate upload on reconnect, the
  hydration mismatch, and the four Design notes. Added regression tests and updated docs.
- CI exposed an existing race that left the scanner on "Checking count…" for up to 10 seconds when
  two refreshes overlapped. Fixed, with a regression test.

**Next**

- Independent QA, Security and Design reviews of #151.

**Blocked**

- Nothing. Legacy unsynced scans are still deleted on upgrade; changing that needs a product decision
  from tegs.

## 2026-12-28 (Cursor) — DES-12 ready for review

**Done**

- Recorded SEC-28 #146 as merged with Design, Security and QA passes. Added SEC-31 to the backlog
  for the non-blocking notes from those reviews.
- DES-12 #150: banner uploads now explain rate limits, concurrent uploads, a busy API and timeouts.
  Added regression tests and updated docs and design copy. The DES-12 card was only on #149, so
  this PR adds it from `main`.

**Next**

- Independent QA and Design reviews of #150.

**Blocked**

- Nothing.

## 2026-12-28 (Cursor) — SEC-28 ready for review

**Done**

- Addressed the #142 follow-ups in #146: verified deletion, independent notice storage, uploads
  bound to the original user, shared sign-out, cross-tab races, end-time refresh on every page,
  cleanup import retries, and Design and QA notes. Added regression tests and updated docs.
- Legacy packs and scans without a user id are still deleted on upgrade with a count-only notice,
  because their original user can't be verified. Changing that retention would need a product
  decision.

**Next**

- Independent QA, Security and Design reviews of #146.

**Blocked**

- Nothing.

## 2026-12-27 (Cursor) — SEC-27 ready for tegs

**Done**

- Recorded Design, Security and QA passes on #142 at `740c9b3`, with no blockers. Marked #142
  ready for review. PM to track the remaining non-blocking notes before public launch.

**Next**

- S4-3 paid checkout once S4-1, S4-2, SEC-1 and ARCH-1 are done.

**Blocked**

- tegs merge of #142.

## 2026-12-27 (Cursor) — SEC-27 review fixes

**Done**

- Recorded the #142 reviews at `eedfcad`: Design changes needed, Security pass, QA pass.
- Fixed the Design findings with a persistent count-only notice for deleted unsynced check-ins,
  final upload results, a warning before the event ends, and an updated ended state. Personal data
  is still deleted at event end.

**Next**

- Re-review of #142, then S4-3 paid checkout once S4-1, S4-2, SEC-1 and ARCH-1 are done.

**Blocked**

- Re-review of #142, then tegs merge.

## 2026-12-27 (Cursor) — SEC-27 event-end door data cleanup

**Done**

- Recorded [#139](https://github.com/rojandhimal/onetickets/pull/139) SEC-13-UI merged to `main`,
  plus S3-6 and S3-7. [#142](https://github.com/rojandhimal/onetickets/pull/142) deletes door
  offline packs and queued scans at event end.

**Next**

- S4-3 paid checkout once S4-1, S4-2, SEC-1 and ARCH-1 are done.

**Blocked**

- QA, Security and ProductDesign reviews on #142, then tegs merge.

## 2026-12-20 (Cursor) — SEC-13-UI onto main

**Done**

- Merged `main` into #132 after #126; Prettier on `copy-s0-s2.md`. #132 then merged into leftover
  `security/sec-13-ask-organiser`, so the Ask form never reached `main`. Re-PR from
  `frontend/sec-13-ui` onto `main` (no remaining conflicts). Flag stays off by default.

**Next**

- CI green; QA/Design/Security; tegs merge.

**Blocked**

- Reviews + CI on the re-PR.

## 2026-12-14 (Cursor) — S3-6 rebased onto main

**Done**

- Rebased [#125](https://github.com/rojandhimal/onetickets/pull/125) onto latest `main` (kept SEC-26
  pack/guests docs + contracts; layered S3-6 acknowledge contract and Mark as checked UI).
- Prior QA + Design pass still applies to the feature; graph refreshed for tegs.

**Next**

- tegs merge #125; rebase S3-7; then SEC-27.

**Blocked**

- nothing.

## 2026-12-14 (Cursor) — S3-6 ready for tegs

**Done**

- [#125](https://github.com/rojandhimal/onetickets/pull/125) undrafted; QA + Design pass at
  `87fc262`; CI green on head after check-in header meta contrast fix (mist on ink, not
  `screen.text` / ink-soft).
- Graph: S3-6 `status=review`, `#125` reviews.qa/design set; frontend now ready for tegs.

**Next**

- tegs merge #125; then S3-7 if free.

**Blocked**

- nothing.

## 2026-12-14 (Cursor) — S3-6 QA fix (per-ticket busy)

**Done**

- Fixed QA/Design blocker on [#125](https://github.com/rojandhimal/onetickets/pull/125): busy state is
  per ticket id (`Set` + ref), so sibling **Mark as checked** rows stay usable while one shows
  Saving…. Unit covers concurrent dismiss while first ack is in flight.

**Next**

- QA + Design re-review on #125; then S3-7 if free.

**Blocked**

- nothing.

## 2026-12-14 (Cursor) — S3-6 Mark as checked

**Done**

- Organiser conflict card **Mark as checked** (handoff 9c / S3-6): marigold row control,
  Saving… busy state, polite live status, focus handoff, empty section after last dismiss.
- Shared contract `acknowledgeCheckInConflictParams` +
  `POST …/check-ins/conflicts/:ticketId/acknowledge` documented for Backend; web falls back to
  per-user `sessionStorage` dismiss when the route is 404/501 (no conflicts table yet).
- Unit tests (`LiveCount`, `check-in-conflicts`) + door e2e with routed conflict payload; docs in
  `docs/api/check-in.md` and `docs/web/navigation.md`.

**Next**

- QA + Design review on draft [#125](https://github.com/rojandhimal/onetickets/pull/125); then S3-7 if free.

**Blocked**

- nothing.

## 2026-12-14 (Cursor)

**Done**

- Sprint 3 closed on main (#116 at `53a533d`). S3-1..S3-5 shipped.

**Next**

- S4 or next ready item.

**Blocked**

- nothing.

## 2026-12-14 (Cursor) — earlier

**Done**

- #114 merged to main at `cc4f6d8` — S3-3 offline pack + S3-4 name search shipped.

**Next**

- S3 follow-ups / next ready item.

**Blocked**

- nothing.

## 2026-12-14 (Cursor, #114 format)

**Done**

- Prettier on NameSearch, ScanClient, offline-pack (+test). Local format:check,
  lint, typecheck, offline-pack unit tests green. Pushed `cda4336` for QA re-review.
  Left `reviews.qa=changes_needed@7259c98`.

**Next**

- QA re-pass #114; then tegs merge.

**Blocked**

- QA re-review on #114.

## 2026-12-14 (Cursor, #114 Design fix)

**Done**

- Offline name search: filter downloaded pack, local admit + queue `by-name` sync.
  Sync banner names the other door when known; clearer signing-key ready hint.

**Next**

- Design re-review #114; wait on QA/Security.

**Blocked**

- Reviews on #114.

## 2026-12-14 (Cursor, S3-3/S3-4 to main)

**Done**

- #110 and #111 merged to main. #112/#113 had landed only into the stack base, so
  S3-3 offline + S3-4 name search are re-opened as a PR onto `main`.

**Next**

- Design/QA/Security on the S3-3+S3-4 PR; tegs merge.

**Blocked**

- Reviews + tegs.

## 2026-12-14 (Cursor, #110 merged)

**Done**

- QA pass closed #110 at c67cdbb; tegs merged #110 to main. #111 retargeted to main.
  #113 landed into the #112 base, so remaining merges are #111 then #112.

**Next**

- Reviews on #111 / #112; tegs merges.

**Blocked**

- Reviews + tegs on #111 then #112.

## 2026-12-14 (Cursor, S3-1 invite e2e)

**Done**

- Invite e2e opens Check-in via the draft event id (avoids organiser-card accessible-name
  mismatch). Organiser home calls `connection()` so `FEATURE_DOOR_CHECK_IN` is read at request
  time, same as `/door`.

**Next**

- CI green on #110; QA re-review.

**Blocked**

- QA pass on #110.

## 2026-12-14 (Cursor, S3-1 CI e2e)

**Done**

- Playwright locators: empty `/door` copy vs public browse; Check-in accessible name
  `Check-in: Invite night`. Raise `MAGIC_LINK_IP_CAP` in e2e so extra door sign-ups do not
  429 the rest of the suite (production default stays 30).

**Next**

- CI green on #110; QA re-review; stack #111–#113.

**Blocked**

- QA pass on #110.

## 2026-12-14 (Cursor, S3-3 offline pack)

**Done**

- S3-3: `GET …/check-ins/pack` (keys, tickets, check-ins); IndexedDB store + queue; ready-screen
  download checklist; scanner Online/Offline badge, offline verify, sync banner on reconnect.

**Next**

- Draft PR stacked on #112. Sprint S3 frontend stories all opened.

**Blocked**

- Organiser double-admit conflict cards fill after sync conflicts; still empty server-side until a
  conflicts table lands (online INV-6 remains one row per ticket).

## 2026-12-14 (Cursor, S3-4 name search)

**Done**

- S3-4: `GET …/check-ins/guests?q=` (masked email) and `POST …/by-name` (`source=name_search`).
- Door scanner: Find guest by name panel with Check in / amber In; same result UX as QR.

**Next**

- Draft PR stacked on #111. Then S3-3 offline pack.

**Blocked**

- Offline name search waits on S3-3 download pack.

## 2026-12-14 (Cursor, S3-5 live check-in count)

**Done**

- S3-5: `GET …/check-ins` now returns `doors[]` (admitted, staff emails, active/idle presence)
  and empty `conflicts[]` (filled after offline sync in S3-3).
- Organiser Check-in tab: big live count, progress bar, last-at, doors list (polls every 10 s).
- Door scanner header already showed `{n} of {m}`; shares the same DTO.

**Next**

- Draft PR stacked on S3-1 (#110). Then S3-4 name search / S3-3 offline pack.

**Blocked**

- Conflicts UI stays empty until S3-3 offline sync can flag double admits.

## 2026-12-14 (Cursor, S3-1 QA e2e fix)

**Done**

- QA re-review blocker: scope organiser **Check-in** link to the event card (`exact: true`,
  listitem filter) so Playwright strict mode does not match **Door check-in** header (`79b3250`).

**Next**

- QA re-review #110; rebase stack #111–#113 onto new head; Security confirm still valid on
  invite preview path.

**Blocked**

- QA pass on #110.

## 2026-12-14 (Cursor, S3-1 review fixes)

**Done**

- Address QA/Design fail on #110: `/invite` dark 9a theme; `invitedByEmail` on preview
  (migration 0015 + lookup); magic-link CTA on preview; e2e invite → sign-in → `/door`.

**Next**

- Re-review #110; then finish S3-5 PR stacked on this branch; S3-4 / S3-3.

**Blocked**

- Waiting on QA / Design / Security re-review of #110.

## 2026-12-14 (Cursor, S3-1 door staff sign-in)

**Done**

- S3-1: `/invite` preview/accept (SEC-7 token), `/door` event+door pick, `/door/scan` online
  check-in on the web origin (session + CSRF Origin). Door staff redirect from `/organiser`.
- Organiser live events → Check-in invite form (`FEATURE_MEMBER_INVITES`).
- API `GET /organisations/:id/door/events` for `scanTickets`. Shared `DoorEventDto`.
- Flags: `FEATURE_DOOR_CHECK_IN` (web), docs, Compose wiring. Scanner stub points at web `/door`.

**Next**

- Draft PR for QA / Security / Design. Then S3-3 offline pack.

**Blocked**

- None for S3-1.

## 2026-12-13 (Cursor, NAV-1 role navigation)

**Done**

- NAV-1: documented every persona entry point in `docs/web/navigation.md` (guest, attendee,
  owner/admin, finance, door staff, scanner stub, missing platform admin). Linked from README,
  local-development, docs/web README and organisations API.
- Public browse header: brand links home; **Organiser sign in**; **My tickets** when
  `FEATURE_ATTENDEE_TICKETS` is on. Compose now forwards booking/tickets/attendee flags to web.
- Organiser home shows the membership role; finance and door staff get distinct copy (door staff
  are not told to become admins); door staff no longer see the paid-tickets ABN notice.
- `scripts/seed-dev-roles.mjs` creates owner + admin/finance/door_staff via Mailpit for local checks.

**Next**

- CI green on #108 after Prettier fix on `project/pm/progress/pm.md` (blank line; file unchanged
  vs main content). Ask QA / Design / Docs to review. Claim S3-1 when SEC-7 merges.

**Blocked**

- S3-1 still waits on SEC-7 (#107).

## 2026-12-12 (Claude, DES-11 card link name)

**Done**

- DES-11: axe-core 4.14 (Dependabot #99) fails `label-content-name-mismatch` on the home and browse
  pages. The card link's `aria-label` put the title first, while the visible text starts with the
  Free badge and date; axe also counts the visible `aria-hidden` category word. Removed the
  `aria-label`: the link's name now comes from its text, with the title first in the DOM, the date
  moved above it with CSS `order`, visually hidden commas, and the Free badge `aria-hidden`. Same
  layout, same spoken name. Removed the unused `cardAriaLabel` helper.
- Local e2e on this branch: 56/56 with axe 4.10.2 and 56/56 with axe 4.14.1. Web unit tests pass
  except the expired My tickets date test, fixed separately in QA-4 (#101).

**Next**

- Design and QA review. After merge, rebase #99 so its e2e job runs on the fix.

**Blocked**

- None.

## 2026-11-07 (Gemini, S2-4 My tickets attendee portal)

- **Done:** Implemented S2-4 attendee portal frontend:
  1. Added `apps/web/src/lib/attendee.ts` client helpers for attendee magic link requests, token verification, session fetching, sign out, pagination, and date-based upcoming/past order partitioning.
  2. Built `/my-tickets` with lookup form for signed-out users (Row 4.2: constant confirmation message preventing account enumeration) and portal view for signed-in attendees (Row 4.1: Upcoming and Past tabs, order cards with date eyebrow, venue, ticket count, and Show QR action; Row 4.7: empty states with link to Browse).
  3. Built `/my-tickets/verify` (Row 4.3): extracts token from hash fragment, immediately strips hash with `history.replaceState` before verification, and redirects to `/my-tickets` or renders expired state.
  4. Added `isAttendeeTicketsEnabled()` in `apps/web/src/lib/flags.ts` gating both server pages behind `FEATURE_ATTENDEE_TICKETS`.
  5. Created `docs/web/my-tickets.md` and added 22 new tests across client helpers, server page gating, lookup, verification, and portal views.
- **Next:** Push branch, open PR for S2-4, and request QA, Security, and ProductDesign reviews.
- **Blocked:** None.

## 2026-10-26 (Codex, S2-2 merge conflict resolution, #59)

- **Done:** Merged current `main` into PR #59, preserving the held-versus-sold availability wording, checkout entry point, and both branches' progress history. Formatting, lint, type checks, graph validation and 31 event-page/checkout tests pass.
- **Next:** CI and independent QA/Security re-reviews on the updated PR.
- **Blocked:** QA and Security re-reviews remain pending.

## 2026-10-26 (S2-2 checkout rework & QA/Security blocker resolution, #59)

- **Done:** Addressed Claude QA's fail review and Security findings on PR #59:
  1. Replaced unauthenticated `/tickets/:orderRef` lookup with 256-bit URL-safe ticket key passed in URL hash fragment (`/tickets/:orderId#key=...`) and stored as SHA-256 hash in `checkout.order_keys`. Unauthenticated public lookup dropped; read requires bearer token.
  2. Replaced `orders_public_select` with strict RLS policies on `checkout.orders` (`orders_tenant` and `orders_buyer`).
  3. Integrated with `stashConfirmedOrder` and `confirmationPath` from `@onetickets/shared` and PR #56's `/tickets/[orderId]` ticket screen.
  4. Placed checkout page `/e/[slug]/tickets` behind `FEATURE_BOOKING` runtime flag.
  5. Trimmed footnote copy per ProductDesign's review.
  6. All 46 Playwright E2E tests, 146 integration tests against PostgreSQL, 200 web unit tests, 49 api unit tests, 43 shared tests pass with 0 axe violations.
- **Next:** Push to `frontend/s2-2-free-checkout`, update PR #59, request QA and Security re-reviews for diff `3c2ff43..head`.
- **Blocked:** None.

## 2026-10-24 (Claude, SEC-10 Turnstile on sign-in)

- **Done:**
  - #74 (DES-9) merged.
  - SEC-10 (#77) adds Cloudflare Turnstile to /signin, /signup and resend, behind `TURNSTILE_ENABLED` on both the web app and the api, off by default.
  - The api checks the token with siteverify before it sends a link, and fails closed with 503 `challenge_unavailable` when Cloudflare can't answer. The per-IP limit is counted before the check, and the per-email limit only after it passes.
  - The enforced CSP allows challenges.cloudflare.com only on the two sign-in pages with the flag on.
  - Cloudflare's test keys are used in Docker and tests, and the api refuses them in production.
  - Written up in ADR 0021.
  - Checks: unit tests (api, web) and api integration tests pass. A real-browser run with a stand-in Cloudflare script showed no CSP violations at 375 or 1280 px, and the fail-closed message appeared.
- **Next:** Security, QA and ProductDesign review. Then the ticket screen against the order API tegs keeps.
- **Blocked:** Real Turnstile keys come from tegs at launch. Nothing blocks the PR.

## 2026-10-24 (Claude, DES-9 share-image fonts)

- **Done:** #72 (SEC-16) merged. DES-9: the event share image now uses Bricolage Grotesque 800 and Figtree 700, as static WOFF cuts of the site's own latin subsets (42 KB together), read once per server. Render time and PNG size are unchanged (warm about 40 ms, 47 KB). Event page e2e checks the image renders.
- **Next:** ProductDesign and QA review. Then wire the ticket screen to real orders once tegs picks the order API.
- **Blocked:** Nothing.

## 2026-10-24 (Claude, SEC-16 organiser sign-out)

- **Done:** #70 (DES-8) merged. SEC-16: "Sign out" in the organiser header calls `POST /auth/sign-out`, then `clearDeviceDrafts()` even when the api fails or is offline, then loads `/signin`. Unit tests for the failure paths, and `e2e/tests/sign-out.spec.ts` at 375 and 1280 px (drafts database gone, old session cookie no longer signs in).
- **Next:** Security, QA and ProductDesign review the PR, including where the control sits.
- **Blocked:** Nothing. Wiring the ticket screen to real orders still waits on tegs's order API choice.

## 2026-10-24 (Claude, DES-8 hero buttons, #70)

- **Done:** #66 (DES-10) merged. DES-8 in #70: from 768 px the event page's Back and Share buttons line up with the 1040 px content column instead of the window edges. The event page e2e checks the alignment at 375 and 1280 px; it fails without the fix (16 px against 144 px at 1280).
- **Next:** ProductDesign reviews #70. Then wire the ticket screen to real orders once tegs picks the order API.
- **Blocked:** Nothing.

## 2026-10-23 (Claude, DES-10 sold-out bar and price note, #66)

- **Done:** #62 (S2-4a) merged. Claimed DES-10 with draft #66: the event page shows "Sold out" only when the api says every ticket is sold, and "All taken right now. Check back in a few minutes." with Get tickets kept while checkout holds fill the event (ARCH-2). Unit tests for both states.
- **Next:** ProductDesign confirms the two copy defaults ("All taken" with no number, held copy in the price row), then Design and QA review #66.
- **Blocked:** Nothing. Wiring the ticket screen to real orders still waits on tegs's order API choice.

## 2026-10-23 (Claude, S2-4a ready for review, #62)

- **Done:** Built "Remove tickets from this device" and 7-day expiry for saved tickets behind `FEATURE_TICKETS`, with Design's copy and Security's four adjustments. The worker checks expiry before serving and fails closed. Remove works offline and without the key, and takes the tickets off the screen. Unit tests, plus e2e at 375 and 1280 px for remove, reload after remove, and expiry on the next visit. All checks and 48/48 e2e pass.
- **Next:** QA, Security and Design review #62.
- **Blocked:** Nothing.

## 2026-10-23 (Claude, S2-4a claimed)

- **Done:** #56 (S2-3 ticket screen) merged. Claimed S2-4a, "Remove from this device" and expiring saved tickets, which Security made a condition of ADR 0020. PM split it out of S2-4 because it needs no order API.
- **Next:** Agree the expiry window with Design and Security, get Design's copy, and build it behind `FEATURE_TICKETS`.
- **Blocked:** Nothing. Wiring the ticket screen to the real order API waits on tegs's choice between #58 and #59.

## 2026-10-23 (Claude, S2-3 QA fixes, #56)

- **Done:** Fixed QA's two findings on #56. The page now always asks the api first (with no key header when it has none), and shows the copy saved on the phone only when that request fails. A refused keyed link deletes the saved copy. Earlier, on 22 Oct: bumped Next to 16.4.2 for three advisories, fixed the gitleaks false positives the repo's way, renumbered the ADR to 0020, and applied Design's revoked and QR-pending copy. Security and Design passed at 3336dff. All checks and 44/44 e2e pass.
- **Next:** QA re-checks 3336dff..head. Wire to the order API tegs picks.
- **Blocked:** tegs's choice between #58's and #59's order API.

## 2026-10-22 (Claude, S2-3 ready for review, #56)

- **Done:** Built artboard 4 behind `FEATURE_TICKETS`: "You're going!", one stub at a time with a touch swipe and Previous/Next, a QR drawn in the browser with Wake Lock, Add to calendar as a bottom sheet or popover, offline through a service worker scoped to `/tickets/` (ADR 0020). Applied ProductDesign's S2-3 fill-ins and the BackendDev's final orders contract (#58). The key leaves the address bar at once and stays in `sessionStorage` for the tab; checkout can stash the created order for an instant first render with `stashConfirmedOrder`. Format, lint, typecheck, all unit tests and the ticket e2e at 375 and 1280 px with axe and the CSP guard pass.
- **Next:** QA, ProductDesign and Security review #56. Import the order types from `@onetickets/shared` once #58 merges. Tell the other tool's checkout about `stashConfirmedOrder` once Security agrees the key flow.
- **Blocked:** Security's OK on the ticket key handling; Design's copy for a revoked ticket ("This ticket no longer works." is a placeholder).

## 2026-10-22 (Claude, S2-3 confirmation and ticket stub)

- **Done:** Claimed S2-3's frontend part (artboard 4: confirmation screen and ticket stub) with a draft PR. Checked main at 7023181 and the open PRs (#53, #54, #55): nothing else touches the confirmation or ticket screens. S2-2 checkout (`/e/:slug/tickets`) stays with the other tool's FrontendDev.
- **Next:** Agree the tickets api contract with the Claude BackendDev. Build "You're going!", the ticket pager, the QR card with Wake Lock, the offline cache and Add to calendar behind a runtime flag, against a typed stub until the api lands.
- **Blocked:** Nothing.

## 2026-10-21 (SEC-14 enforce CSP site-wide)

- **Done:** Implemented SEC-14 site-wide enforced CSP ([ADR 0018](/docs/adr/0018-enforced-nonce-csp-on-event-pages.md)). Exported `strictSiteCsp` in `apps/web/src/lib/security-headers.ts` and configured `apps/web/src/proxy.ts` matcher to apply the strict nonce-based CSP and `Cache-Control: private, no-store` across all page/document routes (excluding API, static assets, and images). Verified `apps/web/src/proxy.test.ts` across page routes and exclusions. Updated ADR 0018 and security checklist in `docs/security/checklist.md`. All 24 test files (156 unit tests) pass.
- **Next:** Open PR for SEC-14, obtain independent QA and Security reviews. Proceed with S2-2 (one-screen free checkout).
- **Blocked:** None.

## 2026-10-18 (SEC-20 explicit attendee contact email)

- **Done:** Continued feature development at tegs's request after verifying S1-5 merged in #44. Implemented the agreed SEC-20 part 2: visible editable viewer-email prefill, save on blur or Next, required contact checklist and focused Add/Change links, server-confirmed Review summary, and API publish refusal with `contact_email` in `missing`. A live event cannot clear its saved contact; existing empty records are not backfilled. Regression coverage includes clearing, mistyped/rejected/offline replacements, private public pages and both browser widths. Updated web and API docs. Format, lint, typecheck, 225 unit tests, 111 integration tests, production build and all 36 browser/axe/CSP checks pass at 375/1280 px; both Review layouts inspected. Integration and browser runs used separate disposable databases. The wizard remains behind `FEATURE_EVENT_WIZARD`; no infrastructure was applied.
- **Next:** Independent QA, Security and ProductDesign review this feature; tegs merges after their verdicts and CI pass. BackendDev checks compatibility with the separate BE-1 PR #46, which edits other portions of the same service. Sprint 1 acceptance remains with QA; SEC-14 is still required before checkout ships.
- **Blocked:** Required independent review verdicts pending; no product scope decision outstanding.

## 2026-10-17 (S1-5 browse upcoming events, #44)

- **Done:**
  - #35 (S1-4 Details and S1-2 offline ticket follow-ups) merged. Restarted from `main` on `frontend/s1-5-browse` and opened draft [#44](https://github.com/rojandhimal/onetickets/pull/44).
  - Built S1-5 (public browse upcoming events, design artboard 1 Discover) at `/`:
    - Server-rendered initial load (`apps/web/src/app/page.tsx`) backed by `browseEvents()` (`GET /public/events`, cached 60 s under tag `browse` and invalidated by `POST /internal/revalidate`).
    - City picker (`Near Sydney · Change` / `Near Melbourne · Change`) switching between Sydney and Melbourne (`apps/web/src/app/Browse.tsx`).
    - Single-select, deselectable `When` (`Tonight`, `This weekend`, `Next 7 days`) and `Price` (`Free`, `Paid`) filter chip groups with `aria-pressed`, matching headings (`Coming up near you`, `On tonight`, `This weekend`, `Next 7 days`), `Prices shown are what you pay. No fees added later.`, and a visually hidden `role="status"` result count (`{n} event(s)`).
    - Event cards with organiser banner (behind `FEATURE_EVENT_BANNER`, falling back to template tint and category word), `Free` badge, date eyebrow in the event's time zone, title, `suburb · venue` (or `Online`), and API-supplied all-in from price (`Free` or `From A$… all-in`, never recomputed in the web app). Each card is a single plain `<a href="/e/{slug}">` whose `aria-label` reads all four facts (ADR 0018).
    - Empty state (`Nothing on for that yet. Try Next 7 days.`), unit tests (`browse.test.ts`, `page.test.tsx`), Playwright E2E spec (`e2e/tests/browse.spec.ts` with `REVALIDATE_SECRET` wired in `e2e/playwright.config.ts`), and docs (`docs/web/README.md`, `README.md`).
  - Completed independent post-merge FrontendDev review of [#38](https://github.com/rojandhimal/onetickets/pull/38#issuecomment-6235749398) (QA-2 flaky publish e2e fix, `2eac3d6`): PASS.
- **Next:** get QA, ProductDesign and Security reviews on [#44](https://github.com/rojandhimal/onetickets/pull/44); then Sprint 1 integrated acceptance and Sprint 2 (S2-1 ticket holds and checkout).
- **Blocked:** nothing.

## 2026-10-16 (11:15 UTC, S1-4 rework, #35)

- **Done:**
  - Reworked [#35](https://github.com/rojandhimal/onetickets/pull/35) after the reviews:
    - About now uses template placeholder prompts (no saved starter text);
    - Design's three #31 fixes and the single-type delete nit;
    - offline ticket edits kept in IndexedDB and synced on reconnect, from any step and before publish (QA's #31 finding, row 1.6, its own commit);
    - QA's nits: "Use a whole number", and a mistake on Tickets is focused instead of dropped.
  - CI now prints the page snapshot and api errors when an e2e test fails (QA-2). I couldn't reproduce the publish e2e failure locally, and CI passed it at 67e2c86.
  - Security passed #35. Local checks pass: web 132 unit tests, e2e 32/32.
- **Next:** QA and Design re-reviews, CI green on bda956e, then S1-5 browse once #35 merges.
- **Blocked:** nothing.

## 2026-10-16 (06:20 UTC, S1-4, #35)

- **Done:**
  - #31 (S1-2) merged. The branch restarted from main.
  - Opened draft [#35](https://github.com/rojandhimal/onetickets/pull/35) (S1-4 Details step, artboard 8b):
    - About with the template starter paragraph (saved by one PATCH after create);
    - the Accessibility fieldset and notes;
    - Cancellations;
    - the contact email for attendees, which never appears on the public page;
    - live character counts, announced politely.
  - Locally: web 129 unit tests and 28 e2e tests pass. The e2e tests cover rows 4.1 to 4.4.
  - Asked QA, ProductDesign (three copy questions) and Security to review.
- **Next:** drive #35 to green and swap in ProductDesign's copy, then S1-5 browse.
- **Blocked:** nothing.

## 2026-10-16 (S1-2, #31)

- **Done:**
  - [#17](https://github.com/rojandhimal/onetickets/pull/17) (S1-1 create-event wizard) and [#23](https://github.com/rojandhimal/onetickets/pull/23) (S1-3 public event page and share image) merged.
  - Built S1-2 (free ticket types, Artboard 8) on `frontend/s1-2-ticket-types`:
    - `TicketsStep` (`apps/web/src/app/organiser/events/new/TicketsStep.tsx`) replaces the step 2 summary placeholder with the full free ticket type editor (`Free ticket. No fees for you or your guests.`, no Free/Paid toggle while `paid_tickets` is off).
    - Fields: `Ticket name`, `How many tickets?` (±5 stepper buttons with `5 fewer tickets` / `5 more tickets` and typed input), `Max per order`, `Sales start` (`When I publish`, `Pick a date and time`) and `Sales end` (`At start time`, `1 hour before`, `1 day before`, `When the event ends`, `Pick a date and time`), converting custom dates/times in `event.timeZone`.
    - Multiple ticket types: non-active types collapse into summary rows (`Free · {n} tickets · up to {m} per order`) with `Edit` and `Remove {name} ticket`.
    - Inline validation for capacity (`Set at least 1 ticket`), max per order (`Can't be more than {capacity}, the number of tickets`), and sales window (`Sales need to end after they start`), plus API 422/409 error handling and `version` sync with wizard autosave.
    - Added unit tests (`Wizard.test.tsx`), Playwright E2E coverage (`e2e/tests/wizard.spec.ts`), and updated `docs/web/README.md`.
- **Next:** get QA, ProductDesign and Security reviews on S1-2, then once S1-2 merges open S1-4 (accessibility and event details) followed by S1-5 (browse upcoming events).
- **Blocked:** nothing.

## 2026-10-16 (00:30 UTC)

- **Done:**
  - #17 (S1-1 wizard) merged. The branch restarted from main.
  - Opened draft #23 (S1-3 event page):
    - public /e/{slug} page and share image;
    - enforced nonce CSP and private no-store;
    - 60 s tagged data cache, plus POST /internal/revalidate for BackendDev's revalidation call;
    - new event-page e2e. Locally: web 117 unit tests and 24 e2e tests pass.
  - Asked QA, Security and ProductDesign to review.
- **Next:** drive #23 to green, then S1-2 (ticket types).
- **Blocked:** nothing.

## 2026-10-15 (13:30 UTC)

- **Done:**
  - #17: merged main in after #16 and #19 landed (7b6989f). The conflicts were only in the ADR index and .gitignore.
  - #17: CI is all green, including e2e (20 tests). It's marked ready for tegs's review.
  - Confirmed BackendDev's #22 (priceCents limit).
- **Next:** open S1-3 (event page) on the branch as soon as #17 merges. Then S1-2.
- **Blocked:** nothing.

## 2026-10-15 (evening)

- **Done:**
  - #17: ProductDesign approved it. Their final copy and focus ring are in 9e98128.
  - #17: QA's three blockers are fixed at 80636d9.
    - The flag is now read at runtime (connection()).
    - The organiser home has Upcoming and Drafts, and "Finish setting up" resumes the last step.
    - There's a wizard e2e with axe and the CSP guard.
  - The non-blocking autosave, error-wording and daylight-saving items are fixed too.
  - Locally, with #16 merged in, all 20 e2e tests pass.
- **Next:** after #16 merges, merge main into #17 and get CI green. Then open S1-3 straight after #17 merges, then S1-2, S1-4 and S1-5.
- **Blocked:** #17's e2e stays red until #16 merges (no events api on main). The merge order is with PM and tegs.

## 2026-10-15 (later)

- **Done:**
  - #17: Security's finding is fixed (e7a3d60). On-device drafts are tied to the user, wiped when another user opens the wizard, and expire after 7 days. Security passed it, and BackendDev added Clear-Site-Data on sign-out in #16.
  - #17: ProductDesign's review is fixed in one push (ae1cc66). That covers the banner upload and crop, honest save states (including the 422 field error), 44 px stepper targets and four copy fixes. The shared index.ts now matches #16's named exports.
  - Checks green locally: format, lint, typecheck, 89 web tests, next build. axe is clean at 375 px.
- **Next:** QA and ProductDesign re-review #17. Then S1-3 (built locally, share image uses ogUrl), S1-2, S1-4 and S1-5.
- **Blocked:** two copy calls are with ProductDesign: the header text for a refused field, and HEIC wording.

## 2026-10-15

- **Done:**
  - #12 merged on 10 Oct.
  - Restarted the branch from the latest main and opened [PR #17](https://github.com/rojandhimal/onetickets/pull/17) as a draft. It's S1-1, the create-event wizard, and it carries the final events contract including `BannerDto.ogUrl`.
  - Checks pass locally: format, lint, typecheck, tests (76 web) and next build.
- **Next:**
  - Drive #17 to green. Reviews from QA, Security and ProductDesign are requested via PM.
  - Then open the S1-3 event page PR after #17 merges, with the share image switched to `banner.ogUrl`.
  - After that: S1-2, S1-4, S1-5.
- **Blocked:**
  - S1-3 waits on #17 because there's one branch.
  - End-to-end testing needs BackendDev's S1 api PR.

## 2026-10-10 (later)

- **Done:**
  - Contract agreed with BackendDev; my local copy is now their events-s1.ts. I've asked them to add nullable name and times, and the places lookup.
  - Reviewed QA's #13.
  - S1-1 copy-deck fixes, plus two new errors: past date and address not picked.
  - S1-3 event page built and committed locally. It covers the key facts, banner behind FEATURE_EVENT_BANNER (on), the share image, and the enforced nonce CSP on /e/:slug (ADR 0018).
  - Results: 89 web tests pass. A Chromium run had no CSP violations, axe was clean at 375 and 1280 px, and there's no sideways scroll.
- **Next:** S1-2 ticket types, S1-4 details, S1-5 browse.
- **Blocked:**
  - S1-1 and S1-3 PRs can't open until #12 merges or tegs allows a branch per story. A decision card is with tegs.
  - The share image needs a JPEG banner rendition from BackendDev; it falls back to the template colour until then.

## 2026-10-10

- **Done:** [#12](https://github.com/rojandhimal/onetickets/pull/12) (shared auth types, ADR index) is green on all five checks and waits on tegs's review. Read the S1 design handoff. Drafted the S1 event and ticket-type contract (zod) at /project/contracts/events-s1-draft.ts and sent it to BackendDev.
- **Done (later):** S1-1 wizard built locally against the draft contract and committed (not pushed). It has template to draft, Basics (name, times, venue lookup, online link), the Review checklist with publish, and the live screen. Autosave runs on blur and every 10 s, with a version check and offline edits in IndexedDB (ADR 0016, claimed). 75 web tests pass. A real Chromium run at 375 px is clean: axe found nothing, there's no sideways scroll, and offline then back online works.
- **Next:** Open the S1-1 PR once #12 merges. Then S1-3 event page, S1-2, S1-4, S1-5.
- **Blocked:** S1-1's PR waits on #12 merging (one branch). It also needs BackendDev's events and places endpoints to work end to end.

## 2026-10-09 (late night)

- **Done:** [PR #9](https://github.com/rojandhimal/onetickets/pull/9) (S0-5 web error tracking) merged, after Security and QA fixes: a scrubbing `/csp-report` endpoint, zod jitless, and the lockfile repair after the main merge. Opened follow-up [PR #12](https://github.com/rojandhimal/onetickets/pull/12): the web app uses the shared auth types, and ADRs 0001 to 0003 are linked in the index.
- **Next:** drive #12 to green, then whatever PM puts next on the board.
- **Blocked:** nothing.

## 2026-10-09 (night)

- **Done:** fixed Security's findings on [PR #9](https://github.com/rojandhimal/onetickets/pull/9): stricter redact() key matching, scrubbers moved to `@onetickets/shared` for the api, and ADR 0003 now requires Sentry's own scrubbing. Security passed it and CI is green, so it's ready for tegs.
- **Next:** once #10 merges, switch the web contract types to `@onetickets/shared`.
- **Blocked:** nothing.

## 2026-10-09 (late)

- **Done:** [PR #9](https://github.com/rojandhimal/onetickets/pull/9) marked ready for review, with CI green. Tested sign-in end to end against BackendDev's [PR #10](https://github.com/rojandhimal/onetickets/pull/10) with real Postgres in a browser: every path works and axe reports no violations. Lined #9's docs up with the docs restructure in #8.
- **Next:** once #10 merges, switch the web contract types to `@onetickets/shared`.
- **Blocked:** nothing.

## 2026-10-09 (evening)

- **Done:** [PR #2](https://github.com/rojandhimal/onetickets/pull/2) (S0-3) merged. Opened draft [PR #9](https://github.com/rojandhimal/onetickets/pull/9): S0-5 web error tracking with its docs and ADR 0003, plus the S0-3 docs and ADRs 0001 and 0002 that missed #2's merge.
- **Next:** drive PR #9 to green; then switch web contract types to `@onetickets/shared` now that the api PR has landed.
- **Blocked:** nothing.

## 2026-10-09

- **Done:** S0-3 web sign-up and empty organiser home. [PR #2](https://github.com/rojandhimal/onetickets/pull/2) passed QA and Security, now targets main with CI green, and is ready for review. S0-5 web Sentry is built and tested on a local branch (40 web tests, live check showed no personal data sent).
- **Next:** add the docs PR #2 needs under the new working agreement (README web section, docs/web auth flow and env vars, ADRs for the magic-link token and email-first sign-in), then push S0-5 web.
- **Blocked:** S0-5 push is waiting on tegs to answer the branch card in the FrontendDev thread (own branch per story), or on PR #2 merging.
