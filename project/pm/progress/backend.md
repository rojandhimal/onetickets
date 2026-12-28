# Progress: backend

Newest first. Format: date, Done, Next, Blocked.

## 2026-12-29 (Cursor) — S4-2 review fixes

- **Done:** Fixed both blockers from the QA, Security and Design reviews of
  [#144](https://github.com/rojandhimal/onetickets/pull/144). Database triggers in migration 0017
  refuse to issue, reserve or renew paid tickets, so an older api can't give them away after a
  rollback. Choosing Paid without a price now shows the error and keeps the choice. Also: no holds
  on paid tickets, a clear message when a ticket becomes paid during checkout, retry focus and size,
  pasted prices such as `A$1,000`, and a way to switch a paid ticket to free while the flag is off.
- **Next:** QA, Security and ProductDesign re-reviews on #144. S4-3/S4-4 must replace the ticket
  trigger's check with a verified payment.
- **Blocked:** Nothing for review. The fee rates and R5 still need tegs before buyers see paid
  tickets.

## 2026-12-27 (Cursor) — S4-2 fee calculator and all-in pricing

- **Done:** S4-2 ([#144](https://github.com/rojandhimal/onetickets/pull/144)) behind
  `FEATURE_PAID_TICKETS`: one server-side pricing function, organiser fee calculator with absorbed
  fees, all-in prices on cards, event pages, checkout and receipts, and migration 0017. Free
  checkout refuses paid tickets.
- **Next:** CI and QA, Security and ProductDesign reviews on #144.
- **Blocked:** Nothing for review. Confirm the provisional fee rates and R5 with tegs before
  turning paid tickets on for buyers.

## 2026-12-27 (Cursor) — S4-1 synced with main

- **Done:** Merged `main` into #130 and resolved conflicts, keeping both Stripe Connect and Ask the
  organiser. Recorded previously merged #124, #129, #133 and #142, and preserved the open
  D-SEC-13-ABUSE decision from the outdated #131.
- **Next:** CI on #130, then merge into `main`.
- **Blocked:** Live Stripe platform account still waits on tegs.

## 2026-12-14 (Cursor) — S4-1 Stripe Connect

- **Done:** Started S4-1: Express Connect behind `FEATURE_PAID_TICKETS` (migration 0016, payments module, Account Link + status + `account.updated` webhook, publish `payouts` gate, Tickets/Review UI card). Flag off by default; fake gateway for tests.
- **Next:** Open draft PR; CI; reviews. Live Stripe platform keys still tegs.
- **Blocked:** tegs Stripe Connect platform account for real onboarding (test keys work locally).

## 2026-12-14 (Cursor), SEC-26 rebase onto main

- **Done:** Rebased `backend/sec-26-check-in-get-hardening` onto `origin/main` (`b7e2b1a` Sprint 4
  kickoff). Resolved `graph.jsonl` role conflicts (kept main S4 pm/frontend/qa/design; kept SEC-26
  backend/security/#124 nodes). Format/lint/typecheck + check-in unit (11) and API integration
  suite green. Force-with-lease push for tegs mergeability.
- **Next:** tegs merge #124.
- **Blocked:** nothing.

## 2026-12-14 (Cursor), SEC-26 ready for tegs

- **Done:** CI green on #124 head `ad5da42`. Security pass@`c2d9250`. Marked PR ready for
  review. Graph: `#124` reviews.security=pass, ci=green; SEC-26 status=review, noted ready for tegs.
- **Next:** tegs merge #124.
- **Blocked:** nothing.

## 2026-12-14 (Cursor), SEC-26 check-in GET hardening

- **Done:** Claimed **SEC-26**. Gated `GET …/check-ins/pack` and `GET …/guests` behind
  `FEATURE_CHECK_IN` (404 `not_found` when off; POSTs keep soft `feature_off`). Capped guests
  `q` at 100 (Zod + service; wildcard escape unchanged). Audit-logged pack downloads as
  `check_in.pack_downloaded` with `eventId` only (org/actor on the audit row). Unit +
  integration tests; `docs/api/check-in.md` updated. Draft PR for Security review.
- **Next:** Security (and QA) review; address feedback.
- **Blocked:** nothing.

## 2026-12-14 (Cursor), SEC-7 merge prep

- **Done:** Merged latest `main` into #107. Security follow-up already landed (`54c747b`: invite
  rate limits, `/invite` no-referrer, `ot_app` RLS int test). Resolving conflicts for tegs merge.
- **Next:** CI green; Security re-review; merge.
- **Blocked:** nothing.

## 2026-12-13 (Cursor), SEC-7 member invite acceptance

- **Done:** [#107](https://github.com/rojandhimal/onetickets/pull/107). Claimed SEC-7.
  Pending invites behind `FEATURE_MEMBER_INVITES`: migration `0014_member_invites` (FORCE RLS,
  soft-cancel, hashed token, `lookup_member_invite`), create/resend + email
  `/invite#token=…` (rate-limited), `GET /members` returns `status: active|invited`, cancel,
  preview/accept (session email must match; `ensure_user` only on accept). Updated
  organisations.int + auth.int invited-staff flows. Seed helpers still insert memberships
  directly; flag-off keeps legacy direct-add. Docs updated. Addressed Security changes_needed.
- **Next:** Independent Security re-review, then QA. Frontend wires S3-1 / S6-6 UI later.
- **Blocked:** Keep flag off for real users until Security passes.

## 2026-12-13 (Cursor), S3-2 reviews clear

- **Done:** Design follow-up on #104 landed (`4c49d5a`). Security, Design, and QA all passed the online check-in slice.
- **Next:** Wait for CI green on tip; tegs merge. Claim SEC-7 (ready) for member invite acceptance.
- **Blocked:** nothing.

## 2026-12-13 (Cursor), S3-2 Design follow-up

- **Done:** Addressing ProductDesign changes_needed on #104: result icons (tick/!/cross), focus to Scan next guest on amber/red, sound+vibration patterns, textarea focus-visible + 16px fields, name/type hierarchy, 44px tap targets, 2px focus halo.
- **Next:** Push fix; Design/QA re-review. Then claim SEC-7 (ready) for invite acceptance.
- **Blocked:** nothing.

## 2026-12-13 (Cursor), S3-2 online check-in

- **Done:** Started Sprint 3 early (no wait for the Jan window). S3-2: `ticketing.check_ins` migration (INV-6 unique per ticket), shared scan contract, `POST .../check-ins` behind `FEATURE_CHECK_IN` for `scanTickets` roles, scanner dark-theme shell with token paste until camera lands. Unit tests for feature-off / bad token / wrong event.
- **Next:** Integration test green; QA/Security review. SEC-7 before S3-1 invites. Offline pack API for S3-3.
- **Blocked:** nothing.

## 2026-10-27 (Codex), SEC-4 attendee access

- **Done:** [#84](https://github.com/rojandhimal/onetickets/pull/84) adds 15-minute single-use attendee links, separate hashed sessions/cookies, revocation, send limits and email-scoped ticket reads. Migration 0012 uses SELECT-only attendee policies rather than the order scope that permits signing. Added confidential mail, privacy headers, pagination, runtime flag and API/frontend handoff docs. Passed format, lint/boundaries, typecheck, 364 application unit tests, 16 script tests, 184 integration tests, production builds and 56 browser/axe/CSP tests on isolated ports. All 17 mutation probes were caught (expiry, replay, session limits/revocation/rotation, scope reset, runtime flag, send/verify caps, confidential mail and order/ticket RLS); guards restored.
- **Next:** Independent QA, Security and ProductDesign review of #84. FrontendDev can use the documented S2-4 contract for its request form, fragment-clearing redemption page and portal. PM should reconcile the board's older “longer-lived” wording with QA/design's 15-minute login link and the separate existing order keys.
- **Blocked:** Keep `FEATURE_ATTENDEE_TICKETS` off until S2-4 is implemented and reviewed; browser token-removal acceptance remains there. Ticket release needs separate authorisation because this session grants read-only access. Review verdicts and CI are required before tegs merges; author-side subagents are not independent reviewers.

## 2026-10-27 (Codex), S2-3 confirmation email

- **Done:** [#83](https://github.com/rojandhimal/onetickets/pull/83) sends transactional ticket confirmations through SMTP/SES with event-local times, venue, cancellation policy, organiser Reply-To and a working order-scoped ticket link. Migration 0011 adds a FORCE-RLS delivery receipt; parallel retries send once, and transport failure preserves the booking for the same checkout to retry. Added hashed per-email/IP send limits and a global cap; confidential ticket mail is omitted from the development console. Updated API/backend/local-development docs and added Mailpit to integration CI. Passed format, lint/boundaries, typecheck, 357 application tests, 16 script tests, 160 integration tests, production build and 56 browser/axe/CSP tests. Mutation probes proved all three send caps and the receipt RLS guard fail closed; guards restored and focused tests passed.
- **Next:** Independent QA, Security and ProductDesign review of #83, including email copy, migration, send limits and retry semantics. SMTP acceptance followed by a failed receipt commit can duplicate an email, never the booking; there is no background resend worker. AWS signing still needs its worker in addition to DEV-8's infrastructure.
- **Blocked:** Review and CI before tegs merges. Sprint 2 acceptance also retains the checkout post-merge review requirements and remaining S2-4 work.

## 2026-10-24 (Claude), BE-7

- **Done:** #64 (BE-6, S3 banner adapter) merged.
- **Done:** BE-7. The public event's `spotsLeft` now counts the same on-sale types as `soldOut`.
  Both come from `eventAvailability` in `catalogue/sales-window.ts`, with unit tests for QA's case
  from #66.
- **Next:** QA review. After that, S2-3 issuing once tegs picks the order API.
- **Blocked:** nothing.

## 2026-10-23 (Claude), BE-6

- **Done:** BE-6, the S3 banner adapter, in #64.
  - `S3BannerStorage` stores banners at `banners/<key>` with the `BANNER_KEY` check and the content type. `read` treats NoSuchKey and AccessDenied as null.
  - `BANNER_STORAGE=s3` with `UPLOADS_BUCKET` selects it.
  - Banner 404s send `no-store`.
  - Docs and `infra/README.md` are updated.
- **Next:** QA and Security reviews. After that, S2-3 issuing once tegs picks the order API.
- **Blocked:** nothing.

## 2026-10-23 (Claude)

- **Done:** #58 (S2-3 signed QR tickets, API), at eda1451. It contains:
  - the QR token codec, signed under the context `onetickets/ticket/v1`;
  - the `TicketSigner` interface and a local Ed25519 signer that works in development and test only;
  - redactor entries for ticket keys and the signing key;
  - ADR 0011 set to Accepted (one key per environment, rotation by key id, sign after commit);
  - the Next.js 16.4.2 bump, ported from #56 for the dependency audit.

  QA and Security passed it, CI is green, and it's ready for tegs. A full orders and tickets API built on 22 Oct is kept in 563a3a6 and `backend/s2-orders-tickets-reference.patch` in the project files, while tegs chooses between it and #59.

- **Next:**
  - Restore orders into #58, or add signing on #59, per tegs's choice. Call `ticketSignerFromEnv()` at startup, as Security asked.
  - Then the confirmation email (row 3.7).
- **Blocked:** tegs's choice of order API.

## 2026-10-22 (Claude)

- **Done:**
  - Built the S2-3 signer and token codec in #58. The signature covers the context `onetickets/ticket/v1`, the local signer works in dev and test only, and the redactor now scrubs ticket keys and the signing key. ADR 0011 is updated to Accepted (one key per environment, sign after commit).
  - Built a full orders and tickets API. PM then moved S2-2's order API to #59, so #58 is cut back to the signer and codec (7c465dd). The orders work is kept at `/project/backend/s2-orders-tickets-reference.patch` and pointed to from #59.
  - Reviewed #54 (SEC-6); it has merged.
- **Next:**
  - Once #59 merges, add ticket signing on its `orders.tickets` in #58.
  - Get #58 green, then QA and Security reviews.
  - Add the `test -s` cert guard to the image job.
  - Build the S3 banner adapter for DEV-5, sending no-store on a 404.
- **Blocked:** Dependency audit is red on every PR from new `next` advisories in apps/web (fixed in 16.4.1). FrontendDev has been asked for the bump.

## 2026-10-21

- **Done:** Implemented **S2-1 Free ticket holds and inventory** on `backend/s2-1-ticket-holds`:
  - Created migration `apps/api/migrations/0008_ticket_holds.sql` adding `inventory.holds` with forced RLS (`holds_tenant`, `holds_public`, `holds_worker`) and added `ticket_inventory_public_hold` to allow atomic updates on published events during checkout.
  - Implemented `InventoryModule` in `apps/api/src/modules/inventory/`: `HoldsRepository`, `HoldsService`, and `HoldsController` under `/public/holds`.
  - Atomic hold reservation with a single conditional update on `inventory.ticket_inventory` (`INV-1`, `INV-2`, ADR 0007).
  - ARCH-2 / INV-15: Distinguishes "sold out" (`sold >= capacity`, `409 sold_out`) from "all taken right now" (`sold + held >= capacity && sold < capacity`, `409 all_taken`). Added `soldOut: boolean` to `PublicTicketTypeDto` and `PublicEventDto`.
  - Enforced per-order limits (`INV-4`), hold renewal up to 20 minutes maximum cap, hold release, and atomic quantity adjustment.
  - Expired holds sweeper in one transaction per hold (`INV-3`), returning stock exactly once under concurrency.
  - Added comprehensive integration tests in `apps/api/test/inventory.int.test.ts` (15 tests covering database CHECK constraint violations, 50 parallel buyers racing for the last 10 tickets, sweeper concurrency with 100 holds, hold lifecycle, and quantity adjustments).
  - Documented module in `docs/backend/inventory.md` and `docs/api/inventory.md`, and updated `docs/backend/catalogue.md` and `docs/api/events.md`.
- **Next:** QA and Security reviews for S2-1 PR, then S2-2 (One-screen free checkout frontend) / S2-3 (QR ticket signing).
- **Blocked:** nothing.

## 2026-10-18

- **Done:** Built the remaining BE-1 catalogue hardening items on `backend/be-1-catalogue-hardening`:
  - Patching a `published` event now refuses moving `startsAt` into the past (`startsAt <= now`) with `422 starts_in_past` (`field: 'startsAt'`), while still allowing edits to other fields on an already-started live event when `startsAt` is unchanged or omitted.
  - Patching an event with `{ kind: 'place', placeId, ... }` now resolves the venue from `PlacesProvider.get(placeId)` on the server, stores the provider's canonical `name`, `address`, `suburb`, `city`, `lat`, and `lng` (cleaned through `toPlainLine`), and refuses unknown `placeId`s with `422 unknown_place` (`field: 'venue'`).
  - Public repository queries (`EventsRepository.findPublished` and `EventsRepository.browse`) now project only public columns in SQL (`PUBLIC_EVENT_COLUMNS` and explicit browse card columns), computing `catalogue.organiser_name(organisation_id) as organiser_name`, `(contact_email is not null) as has_contact_email`, and stripping an online venue's `url` in SQL so `organisation_id`, `contact_email`, and online `url` never enter the API process on public reads.
  - Added integration tests for all three items (verified by mutation checks) and updated `docs/backend/catalogue.md` and `docs/api/events.md`.
- **Next:** QA and Security reviews on the BE-1 hardening PR, then Sprint 2 free ticket checkout (`S2-1`).
- **Blocked:** nothing. The S3 banner adapter (`S1-3`) waits on DevOps' bucket (`DEV-3`).

## 2026-10-16 (evening)

- **Done:** QA and Security passed [#34](https://github.com/rojandhimal/onetickets/pull/34) at c5acdb3, and all five checks are green there. I marked it ready for review, and PM has queued it for tegs.
- **Next:** When #34 merges, restart claude/backend-mo4kfg from main and do DEV-4 (Docker image builds in PR checks). After that, the publish contact-email fallback if Security and ProductDesign put it in the api. Then live events moved into the past, server-side place resolution, and the narrower public projection.
- **Blocked:** nothing.

## 2026-10-16 (later)

- **Done:** tegs merged #25, which includes BE-4's fan-out to every web task. I opened draft [#34](https://github.com/rojandhimal/onetickets/pull/34) for QA's #23 finding:
  - Organisation names are now stored as one line of plain text, and a markup-only name gets 422.
  - The sanitiser moved to apps/api/src/text.
  - Migration 0007 cleans the names already stored, through a backfill policy. A test checks the SQL copy against the api on 2,015 inputs, and mutation checks pass.
- **Next:** QA and Security on #34. Then DEV-4 (Docker builds in PR checks), live events moved into the past, server-side place resolution, and the narrower public projection.
- **Blocked:** nothing.

## 2026-10-16

- **Done:** tegs merged #22. I restarted claude/backend-mo4kfg from main and opened draft [#25](https://github.com/rojandhimal/onetickets/pull/25) for BE-1 Cache-Control and revalidation, with all local checks passing. The design is agreed with FrontendDev (`{ slugs }` payload; the web holds the tags) and DevOps (WEB_INTERNAL_URL and REVALIDATE_SECRET come in their next infra PR).
- **Next:** QA's review and CI on #25 (Security passed it). Then QA's #23 finding: organisation names skip toPlainLine. That means moving the sanitiser somewhere both identity and catalogue can import, plus a migration to clean existing names. After that, the next BE-1 item: server-side place resolution, live events that move into the past, or a narrower public projection.
- **Blocked:** nothing. #25 stays off in AWS until DevOps' secret and FrontendDev's revalidate route land.

## 2026-10-15 (late night)

- **Done:**
  - #22 marked ready (CI green on 478a91b, QA passed). PM queued it for tegs; BE-2 and BE-3 are closed by it.
  - BE-1 Cache-Control and revalidation built and committed locally (471bd7a, local branch be1-cache), not pushed while #22 is open.
    - A found event and browse send `public, max-age=0, s-maxage=60, stale-while-revalidate=300`. Every other api response, 404s and errors included, sends no-store.
    - Publishing or editing a live event POSTs `{ slugs }` to WEB_URL/internal/revalidate with REVALIDATE_SECRET. It's off when unset.
    - Tests and mutation checks pass. Docs are updated.
  - Sent the design to FrontendDev (payload, and whether the page is cached at the edge or with ISR) and to DevOps (the new REVALIDATE_SECRET for the api and web).
- **Next:** When #22 merges, restart claude/backend-mo4kfg from main, apply the commit, open the PR, and ask QA and Security to review.
- **Blocked:** nothing.

## 2026-10-15 (night)

- **Done:** #22 now follows PM's "from" rule (cheapest type on sale, else cheapest of all). QA asked that the browse free/paid filter use the same rule, so in 3be9651 I moved it into one SQL function, catalogue.from_price_cents (migration 0006). Cards, the filter and the event page all read it. I added QA's three cases and a SQL/TS on-sale parity test, and mutation-checked them. FrontendDev agreed the contract.
- **Next:** QA passed #22 at 3be9651. QA then asked (not blocking) for a stronger SQL/TS on-sale parity test, which I pushed as 478a91b. It's test-only and kills all four surviving mutants. PM had carded that test as BE-3 for a follow-up PR, but our messages crossed, so it's already in #22. Mark #22 ready once CI is green on 478a91b. After that, the next BE-1 item.
- **Blocked:** nothing. The S3 adapter is waiting on DevOps' bucket.

## 2026-10-15 (late)

- **Done:** tegs merged #16 (S1 api) at 13:20 UTC. I restarted my branch from main and opened draft [#22](https://github.com/rojandhimal/onetickets/pull/22) for BE-1. It adds one pricing function (pricing.ts) used by both the browse cards and the event page, and a priceCents max of A$10,000 (zod plus a DB CHECK, migration 0005). Local Postgres now matches CI: migrations run as onetickets_owner, a non-superuser.
- **Next:** FrontendDev's OK on the contract, QA review of #22, and CI. Then the next BE-1 item. The S3 adapter is waiting on DevOps' bucket.
- **Blocked:** nothing.

## 2026-10-15 (evening)

- **Done:** I fixed QA's four #16 blockers in 4cc4e2b:
  - INV-1 inventory table with the sold+held<=capacity CHECK and sync triggers.
  - A fixed-point SEC-3 sanitiser.
  - A test for the paid-ticket check on edits.
  - Role, browse and pinned-clock DST tests, verified by mutation.
  - docs/backend/catalogue.md.
    Earlier today: Security passed #16 at 8abb201 (RDS migration fix and Clear-Site-Data on sign-out).
- **Next:** QA and Security re-checks, and #16 CI green. Then the S3 banner adapter.
- **Blocked:** nothing.

## 2026-10-15 (later)

- **Done:** I fixed Security's #16 review (82acc18 and 05c061d):
  - Public names and venue text are now cleaned to one line. This was the blocker.
  - Banner uploads are checked by file signature before decoding.
  - organiser_name() is owned by a NOLOGIN ot_public_reader role.
  - The upload rate limit and concurrency are left for SEC-15.
  - Docs and ADR 0017 are updated. All checks pass locally, with 88 integration tests.
- **Next:** Drive #16 CI green, through QA and the Security re-check. Then the S3 banner adapter, once DevOps has the bucket.
- **Blocked:** nothing.

## 2026-10-15

- **Done:** #14 (S0-5 api) merged on 10 Oct, which closes Sprint 0. I restarted my branch from main and opened the S1 api as draft [#16](https://github.com/rojandhimal/onetickets/pull/16). It includes the BannerDto.ogUrl preview image FrontendDev asked for, and the integration tests pass locally (87/87). QA and Security have been asked to review it.
- **Next:** Get #16 green and through QA and Security. Then the S3 banner adapter, once DevOps has the bucket.
- **Blocked:** nothing.

## 2026-10-10 (later)

- **Done:** Fixed the #14 review. Error logs now keep their type and stack with PII redacted, an int test covers a throwing route, and the gitleaks false positive is cleared. The S1 api is built locally and all its checks pass (84 integration tests): events with RLS, template drafts with versioned autosave, free ticket types, publish, banners, venue lookup, the public page, browse, SEC-3 plain text, and ADR 0017. The contract is agreed with FrontendDev; the final version is at contracts/events-s1.ts.
- **Next:** Open the S1 api PR as soon as #14 merges. Then the S3 banner adapter once DevOps has the bucket.
- **Blocked:** The S1 PR waits on #14 merging, because I can only push to one branch. #14 waits on CI, QA and Security re-checks, and tegs's review.

## 2026-10-10

- **Done:** S0-5 api observability is up as draft [#14](https://github.com/rojandhimal/onetickets/pull/14). It adds JSON logs with requestId, userId and organisationId, PII masked using the shared redact(), Sentry tagged with environment and release, and traces from web to api to Postgres. Tests prove a PII sample never leaks, and docs are in docs/backend/observability.md. QA, Security and DevOps have been briefed (the Dockerfile CMD needs `--import`).
- **Next:** Agree the S1 events and ticket-type zod contract with FrontendDev in packages/shared. Then build the S1 api: events with RLS, free ticket types, banner storage, public read and browse, and SEC-3 sanitising.
- **Blocked:** nothing. #14 waits on CI, QA and tegs's review.

## 2026-10-09 (evening)

- **Done:** [#10](https://github.com/rojandhimal/onetickets/pull/10) (S0-3 sign-in) passed QA and Security after fixes: MFA enrolment email, revoking the old session on re-sign-in, unspoofable per-IP limits (TRUST_PROXY_HOPS=0 locally), a rolling hourly cap on sign-in emails, and a recovery-code RLS test. CI is green and the PR is marked ready for review.
- **Next:** Merge main into #10 after #7, #8 and #11 land. Then S0-5 api observability on the shared scrubbers from #9.
- **Blocked:** nothing. #10 waits on tegs's review.

## 2026-10-09 (later)

- **Done:** S0-4 merged ([#6](https://github.com/rojandhimal/onetickets/pull/6)). S0-3 sign-in is up as draft [#10](https://github.com/rojandhimal/onetickets/pull/10), with docs (API, env vars, ADR 0002) and the S0-4 docs. It covers magic link, Google behind config, sessions, TOTP MFA, and SES/SMTP/console mail.
- **Next:** Get #10 green, then S0-5 api observability.
- **Blocked:** nothing. #10 waits on CI and tegs's review.

## 2026-10-09

- **Done:** S0-1 monorepo and CI merged ([#1](https://github.com/rojandhimal/onetickets/pull/1)). S0-4 orgs, roles, RLS and step-up MFA rules are up as [#6](https://github.com/rojandhimal/onetickets/pull/6), including QA's tests for audit isolation and the forced-RLS guard. S0-3 auth (magic link, sessions, TOTP MFA, Google behind config, SES/SMTP/console mail) is built locally with 57 tests green. The api Dockerfile and compose Postgres binding went to DevOps (#4).
- **Next:** Open the S0-3 auth PR with docs (API endpoints, env vars, an ADR on sessions and magic links) once #6 merges. Then the CI hardening PR (SHA pins, api-image job) after #4 lands. Then S0-5 api observability.
- **Blocked:** #6 waits on tegs's review. The S0-3 PR can't open until #6 merges, because only one branch is allowed (the decision card on own branches is unanswered).
