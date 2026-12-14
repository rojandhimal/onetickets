# Sprint 3 QA checklist: check in at the door

Owner: QA thread. Sources: the acceptance criteria in the [MVP sprint backlog](https://claude.ai/code/artifact/908caae3-7868-4e89-9a10-4da3f5d376ae), the design handoff [handoff-s3.md](/project/design/handoff-s3.md) (canvas v20), [ADR 0011](/docs/adr/0011-signed-offline-qr-tickets.md), [test-strategy.md](test-strategy.md) INV-6, and the Definition of Done in [CONTRIBUTING.md](/CONTRIBUTING.md). Prepared on 14 Dec 2026 for acceptance on `main`. Statuses: ⬜ not run, ✅ passed, ❌ failed, ⏸ needs staging.

Stories on `main`: S3-1 (#110), S3-2 (#104), S3-3 (#114), S3-4 (#114), S3-5 (#111).

Every story must meet the Definition of Done:

- CI runs against real Postgres with enforced RLS.
- Screens work at 375 px, by keyboard and with a screen reader. axe at 375 and 1280 px is enforced by e2e, with no horizontal scrolling and no CSP violation.
- The module boundary rule passes (`./scripts/check-boundary-rule.sh`).
- An inventory or money change comes with an invariant test (INV-6 for check-in).
- Unfinished work sits behind a runtime feature flag (`FEATURE_CHECK_IN`, `FEATURE_DOOR_CHECK_IN`, `FEATURE_MEMBER_INVITES`).
- Repo documentation is updated in the same PR (`docs/api/check-in.md`, navigation as needed).

"Auto" means a test in CI; the layer is in brackets.

---

## S3-1 Door staff sign-in

| #   | Check                                                                                                                                                                                               | How                                                   | Status |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------ |
| 1.1 | **Organiser invite:** From the event Check-in tab, owner/admin invites by email with role (Door staff default; Admin and Finance listed). Status line "Invite sent to …".                           | Auto (e2e `door.spec.ts` invite path)                 | ✅     |
| 1.2 | **Invite landing (9a invite):** Link opens who invited them, what they can/can't see, email, and "Email me a sign-in link" (magic link).                                                            | Auto (e2e invite page + Mailpit / api log)            | ✅     |
| 1.3 | **Pick (9a pick):** Today's and upcoming published events for that organisation only as radio cards; door name chips (Main door, Side gate, Box office) plus "Other…" text field. Door name stored. | Auto (e2e pick → ready; integration door events list) | ✅     |
| 1.4 | **Ready → scan:** After pick, ready screen shows event and door; "Start scanning" reaches `/door/scan`.                                                                                             | Auto (e2e)                                            | ✅     |
| 1.5 | **Door staff scope:** Door staff never see organiser nav, sales or money. Only door screens (9a/9b). Non-members and anonymous get 401/404 on check-in APIs.                                        | Auto (e2e redirect / integration auth matrix)         | ✅     |
| 1.6 | **Feature flags & docs:** Path gated by `FEATURE_DOOR_CHECK_IN` / `FEATURE_MEMBER_INVITES`; docs updated.                                                                                           | Auto (unit flags) + review                            | ✅     |

---

## S3-2 Scan a QR code

| #   | Check                                                                                                                                                                                        | How                                                                 | Status |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------ |
| 2.1 | **Admit (INV-6):** First valid scan returns green "Admit 1" with name and ticket type; records one check-in. Second scan of same ticket returns amber "Already in" with previous door/time.  | Auto (integration `check-in.int.test.ts`; unit service)             | ✅     |
| 2.2 | **Concurrent admit (INV-6):** Two parallel first scans yield one `admit` and one `already_in`; `checkedIn` stays 1.                                                                          | Auto (integration concurrency)                                      | ✅     |
| 2.3 | **Invalid:** Wrong event / malformed / not a ticket → red "Not valid" with reason; no admit.                                                                                                 | Auto (integration wrong_event; unit malformed)                      | ✅     |
| 2.4 | **Result UX:** Full-screen result `role="alert"`; focus to "Scan next guest". Valid auto-dismiss ~1.5 s; amber/red stay until dismissed. Icons differ (tick / ! / cross).                    | Code + unit/e2e spot-check (camera continuous scan is device-bound) | ✅     |
| 2.5 | **Sound & vibration:** Admit short high tone + 80 ms vibrate; already_in two mid tones + 80-80-80; invalid low buzz + 400 ms. Honour silent switch for sound; always vibrate when supported. | Unit/code review of `ScanClient` helpers                            | ✅     |
| 2.6 | **Scanner shell:** Door scanner shows viewfinder / paste fallback, hint copy, continuous path (no shutter). Works at 375 px with axe.                                                        | Auto (e2e door scan accessible)                                     | ✅     |
| 2.7 | **Feature flag:** `FEATURE_CHECK_IN` off → `feature_off` / no admit.                                                                                                                         | Auto (unit)                                                         | ✅     |

---

## S3-3 Offline mode

| #   | Check                                                                                                                                                                                                     | How                                           | Status |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------ |
| 3.1 | **Ready download:** Ready screen downloads pack with progress bar and checklist (tickets/guest names, signing key, refunded/cancelled, check-ins from other doors). Hint "Do this on Wi‑Fi before doors." | Auto (e2e ready) + code review                | ✅     |
| 3.2 | **Start scanning gate:** Primary CTA appears when pack items needed for scan are ready (key absence may keep online-only with status hint).                                                               | Auto (e2e) + code                             | ✅     |
| 3.3 | **Online/Offline badge:** Scanner header shows Online (green) or Offline (amber) plus "{n} to sync" when queued; state not colour-only.                                                                   | Code review `ScanClient`                      | ✅     |
| 3.4 | **Offline verify & queue:** Offline QR verify against pack; admits enqueue with client id; already_in / invalid from local pack.                                                                          | Auto (unit `offline-pack` / `offline-verify`) | ✅     |
| 3.5 | **Sync on reconnect:** When back online, queued scans upload; dismissable amber `role="status"` banner ("Synced n scans." / double-admit organiser flag copy).                                            | Code review + prior PR QA                     | ✅     |
| 3.6 | **Pack API:** `GET …/check-ins/pack` returns keys, tickets, guests (masked email), check-ins. Documented.                                                                                                 | Docs + prior PR / integration surface         | ✅     |

---

## S3-4 Name search fallback

| #   | Check                                                                                                                                            | How                                             | Status |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ------ |
| 4.1 | **"Find guest by name"** opens search over guests (API online; pack offline).                                                                    | Code + unit `searchGuestsInPack`                | ✅     |
| 4.2 | **Result rows:** Name, ticket type, masked email (`j•••@example.com`). Not yet in: green Check in. Already in: amber In with time.               | Auto (unit offline; API masks in docs/service)  | ✅     |
| 4.3 | **Check in by name:** Same full-screen green admit result as a scan; records check-in (`source=name_search`). Offline path updates pack + queue. | Auto (unit `checkInGuestOffline`; service unit) | ✅     |
| 4.4 | **Revoked skipped:** Revoked tickets do not appear in offline search.                                                                            | Auto (unit)                                     | ✅     |

---

## S3-5 Live check-in count

| #   | Check                                                                                                                                                           | How                                  | Status |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------ |
| 5.1 | **Door header:** "{count} of {issued} checked in", `aria-live="polite"`, refreshed at least every 10 s while online.                                            | Auto (e2e text; code poll)           | ✅     |
| 5.2 | **Organiser Check-in (9c):** Big count vs issued, progress bar, "last at …"; Doors list with staff, admitted, presence; conflicts card after double-admit sync. | Integration tally + `LiveCount` code | ✅     |
| 5.3 | **Count DTO:** `GET …/check-ins` returns `checkedIn`, `issued`, `lastAt`, `doors[]`, `conflicts[]`.                                                             | Auto (integration + unit count)      | ✅     |
| 5.4 | **Organiser can scan:** "Scan tickets on this phone" / door entry reaches 9a pick.                                                                              | Auto (e2e organiser → `/door`)       | ✅     |

---

## Prerequisites & Security gates

| #   | Check                                                                                                     | How                            | Status |
| --- | --------------------------------------------------------------------------------------------------------- | ------------------------------ | ------ |
| P.1 | **Role / tenancy:** `scanTickets` required; stranger/anonymous denied; door events scoped to org.         | Auto (integration)             | ✅     |
| P.2 | **PII:** Guest search emails masked; QR tokens still carry no name/email (ADR 0011).                      | Auto (unit/integration) + docs | ✅     |
| P.3 | **Boundaries & format:** `pnpm format:check`, lint, typecheck, boundary rule, unit suite green on `main`. | Local CI-equivalent            | ✅     |
| P.4 | **Docs:** `docs/api/check-in.md` covers door list, scan, pack, guests, by-name, live count.               | Review                         | ✅     |

---

## Sprint 3 demo run

- [ ] On staging (or local with flags on), at 375 px: owner invites door staff → magic link → pick event/door → ready download → start scanning.
- [ ] Admit a valid QR (or paste token); confirm green Admit 1 and count increments.
- [ ] Rescan same ticket → amber Already in.
- [ ] Toggle offline: download pack, admit offline, reconnect and see sync banner.
- [ ] Find guest by name online and offline; check in; masked email visible.
- [ ] Organiser Check-in tab shows live count, doors list, and (if forced) conflict card.
