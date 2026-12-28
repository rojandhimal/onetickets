# Progress: security

Newest first. Format: date, Done, Next, Blocked.

## 2026-12-28 (Cursor) — SEC-9

- **Done:** Recorded SEC-29 as merged (#148, `95da2a5`) and added backlog items SEC-30 and DES-12.
  SEC-9 [#149](https://github.com/rojandhimal/onetickets/pull/149): hourly cleanup of spent magic
  links and OAuth states, expired sessions and old rate-limit rows, through a restricted database
  function in migration 0018 (after S4-2's 0017).
- **Next:** Independent QA and Security reviews of #149. Audit-log deletion after one year remains
  separate.
- **Blocked:** Docker unavailable locally; integration and e2e tests run in CI.

## 2026-12-27 (Cursor) — SEC-29

- **Done:** Recorded SEC-15 as merged (#145, `3fa20fe`). SEC-29
  [#148](https://github.com/rojandhimal/onetickets/pull/148): banner upload timeouts, early event
  ownership check, no counter writes for already rate-limited uploads, and tests with literal
  limits. No database migration.
- **Next:** Independent QA and Security reviews of #148. The organiser UI message for limited
  uploads can be a separate design task.
- **Blocked:** Docker unavailable locally; integration and e2e tests run in CI.

## 2026-12-27 (Cursor)

- **Done:** SEC-15 [#145](https://github.com/rojandhimal/onetickets/pull/145): per-user banner
  upload rate limit using the existing Postgres counters, bounded in-flight uploads, and one image
  processing job at a time with release on errors. Added unit and integration tests and docs.
- **Next:** Independent QA and Security reviews of #145.
- **Blocked:** Docker unavailable locally; integration and e2e tests run in CI.

## 2026-12-14 (Cursor)

- **Done:** #126 SEC-13 ready for tegs: CI green on head `5c4c772` (product SHA still
  `f52a918`; later commits are graph/progress only). Undrafted. Graph: `#126` `ci=green`,
  QA+Security `pass@f52a918`. Non-blocking: `D-SEC-13-ABUSE` for tegs; FrontendDev form
  (SEC-13-UI) separate.
- **Next:** FrontendDev form; tegs on D-SEC-13-ABUSE; next security review.
- **Blocked:** abuse-reporting scope needs tegs (non-blocking for #126).

## 2026-12-14 (Cursor) — earlier

- **Done:** Security review #126 SEC-13 at `f52a918`: pass (authz/Origin, feature flag default
  off, same 202 for known/unknown/no-contact, rate limits + trusted proxy, no organiser email
  disclosure, hashed rate keys, no PII in failure logs, email forwarding safety, tests/docs).
  Graph: `reviews.security=pass@f52a918`; open decision `D-SEC-13-ABUSE` for tegs (non-blocking).
  Left draft for author.
- **Next:** FrontendDev form; tegs on D-SEC-13-ABUSE; next security review.
- **Blocked:** abuse-reporting scope needs tegs (non-blocking for #126).

## 2026-12-14 (Cursor) — earlier

- **Done:** SEC-13 Ask the organiser API-first: `POST /public/events/:slug/contact` behind
  `FEATURE_ASK_ORGANISER`, forwards to organiser contact with Reply-To only, same `202 accepted`
  for known/unknown/no-contact, per-email/per-IP/global rate limits, plain-text validation, no
  message storage, privacy notes + API/threat-model docs. Abuse reporting left as tegs decision.
  Shared `askOrganiserBody` for FrontendDev. UI deferred.
- **Next:** Land draft PR; FrontendDev wires form; review SEC-26/27 when ready.
- **Blocked:** tegs decision on abuse-reporting recipient/scope (documented in privacy-notes).

## 2026-12-14 (Cursor) — earlier

- **Done:** Passed #124 SEC-26 at `c2d925045d9b3691c5cf91c0d2d403ff54ddb6e5`
  (pack/guests FEATURE_CHECK_IN 404, q max 100, pack audit without PII). Graph:
  `reviews.security=pass@c2d9250…`. SEC-13 still held in backlog.
- **Next:** Hold SEC-13; review next security PR.
- **Blocked:** nothing.

## 2026-12-14 (Cursor) — earlier

- **Done:** #119 merged (`dade71f`); main CI green. Idle until the next security-touching PR.
- **Next:** Review next security PR (or SEC-26/27 when claimed).
- **Blocked:** nothing.

## 2026-12-14 (Cursor) — earlier

- **Done:** Carded SEC-26 (pack/guests flag + q cap + pack audit) and SEC-27 (event-end
  IndexedDB wipe) from #114 non-blocking notes. Sprint 3 closed; idle.
- **Next:** Review next security PR (or SEC-26/27 when claimed).
- **Blocked:** nothing.

## 2026-12-14 (Cursor) — earlier

- **Done:** #116 merged at `53a533d` (Sprint 3 acceptance). Sprint 3 closed. Graph:
  `meta.main=53a533d`. Idle until the next security-touching PR.
- **Next:** Review next security PR.
- **Blocked:** nothing.

## 2026-12-14 (Cursor) — earlier

- **Done:** #114 merged to main at `cc4f6d8` (S3-3 + S3-4). Graph: PR merged, S3-3/S3-4 done,
  `meta.main=cc4f6d8`. Idle until the next security-touching PR.
- **Next:** Review next security PR.
- **Blocked:** nothing.

## 2026-12-14 (Cursor) — earlier

- **Done:** Re-passed #114 at `c12cc82` (`c02b2b2..HEAD`): Prettier-only on NameSearch / ScanClient /
  offline-pack (+test); no authz, pack contents, PII, sync, or IndexedDB semantics changes. Prior
  product pass at `c02b2b2` still stands. Graph: `reviews.security=pass@c12cc82`.
- **Next:** Review follow-ups or next security PR.
- **Blocked:** nothing.

## 2026-12-14 (Cursor) — earlier

- **Done:** Re-passed #114 at `c02b2b2` (`815725fd..HEAD`): offline name search/admit from pack
  excludes revoked; sync `kind: name_search` → authenticated `POST …/by-name` + `clientCheckInId`;
  no new secrets; server tenancy unchanged. Graph: `reviews.security=pass@c02b2b2`.
- **Next:** Review follow-ups or next security PR.
- **Blocked:** nothing.

## 2026-12-14 (Cursor) — earlier

- **Done:** Passed #114 S3-3 + S3-4 at `815725fd` (pack public keys only, masked emails, scanTickets
  authz, offline verify, FEATURE_CHECK_IN on POSTs, IndexedDB wipe on sign-out). Non-blocking: GET
  pack/guests flag parity, pack audit log, guests `q` max length, event-end wipe. Graph:
  `reviews.security=pass@815725fd`.
- **Next:** Review follow-ups or next security PR.
- **Blocked:** nothing.

## 2026-12-14 (Cursor) — earlier

- **Done:** Security review #110 S3-1 at `e25a51b`: pass (auth, invites, tenancy, PII, flags). Head
  later added invite dark theme + `invitedByEmail` preview (Design 9a); inviter email on public preview
  is intentional. Graph: `reviews.security=pass@e25a51b`.
- **Next:** Review #113 S3-3 offline pack when routed.
- **Blocked:** nothing.

## 2026-12-13 (Cursor)

- **Done:** Passed #104 S3-2 online check-in at c2f9f70 (RLS FORCE, scanTickets authz, timingSafeEqual, FEATURE_CHECK_IN on POST, INV-6 unique). Non-blocking: GET count flag parity, cross-tenant check_ins RLS case, S3-3 clientCheckInId 23505 handling.
- **Next:** Review #103 DEV-9 soft-gate deploy.
- **Blocked:** nothing.

## 2026-12-12 (Claude)

**Done**

- SEC-25: the scheduled secret scan has failed every Sunday since 26 Oct. gitleaks scans every branch
  and flags the KMS key spec line (generic-api-key) in `infra/modules/ticket-signing/main.tf` at
  `c4de54c` on the DEV-8 branch. The value is the AWS key type name for Ed25519, not a secret.
  Added the exact fingerprint to `.gitleaksignore`; any other finding still fails the scan.

**Next**

- QA review of SEC-25. If DEV-8 is rebased, its new commit will need the same treatment, or a
  `gitleaks:allow` comment on that line.

**Blocked**

- None.

## 2026-10-24 (Claude)

**Done**

- #71 SEC-23: pass at f388e02. nodemailer 10.0.10 to 10.1.7, exact pin, lockfile integrity matches npm, no code change.
- #72 SEC-16: changes needed at 9872a88. A failed POST /auth/sign-out still navigates to /signin with the session live; asked for an error state and tests.
- #72: pass at d018f02. Failed sign-out stays on the page with an alert; drafts still cleared.
- #75 SEC-24: pass at afeac8f. jsdom 30.1.3 / undici 8.12.3 / dom-selector 10.0.5, dev-only, integrities match npm.

**Next**

- Orders/tickets table diff once tegs picks #58's patch or #59. Re-check #59 after fixes.

**Blocked**

- None.

## 2026-10-23 (Claude)

**Done**

- #61 DEV-5: delta check 302d454..28193ce (merge of main). Infra unchanged, diff vs main is infra + graph.jsonl only. Pass holds.
- S2-4a (#62 draft) plan approved for FrontendDev: 7-day expiry after event end, checked on fetch too, fails closed, offline Remove, tests.
- #62 S2-4a: pass at 7d8f61d. Expiry fails closed in the worker and the page, offline Remove clears the cache, worker and session keys. Satisfies the ADR 0020 condition for FEATURE_TICKETS.
- #62: pass holds at d99df5f (copy change, QA fix 4d117c6 shows Remove whenever the order copy is cached, merges of main).
- #63 DEV-7: pass at 10f6255. CI checks the api image's sslrootcert matches apps/api/certs, fails closed, no new permissions.
- #63: pass holds at 184d4f9 (QA's pipefail and non-empty-hash fix 13c268d, plus main).

**Next**

- Orders/tickets table diff once tegs picks #58's patch or #59. Re-check #59 after fixes.

**Blocked**

- None.

## 2026-10-22 (Claude)

- **Done:**
  - Since the 16 Oct entry: S1-4 [#35](https://github.com/rojandhimal/onetickets/pull/35) passed through 16103ea and merged. SEC-20 part 1 [#41](https://github.com/rojandhimal/onetickets/pull/41) passed at 3c69b6f and merged. DEV-4 [#42](https://github.com/rojandhimal/onetickets/pull/42) (CI image build) passed at 532c207.
  - Held 17 to 22 Oct at PM's request while tegs chose how the teams run; now unpaused under working agreement section 4.
  - SEC-6 [#54](https://github.com/rojandhimal/onetickets/pull/54) (RDS verify-full): **pass** at 72feb4c, with CI green. The bundle is byte-identical to AWS's ap-southeast-2 truststore. verify-full covers every login URL, the migrations and db-roles. The CA is pinned to rds-ca-rsa2048-g1.
  - S2-3 design feedback to the Claude BackendDev:
    - Sign a context prefix with the payload, and check the event id at the scanner.
    - A per-environment key rotated by key id is accepted, provided ADR 0011 is updated, Ed25519 support in Sydney KMS is confirmed (otherwise P-256), and a revoked key id forces a reissue.
    - The local signer refuses to run outside dev and test, and CI generates its seed.
    - The worker gets a column-level grant.
    - The order token carries at least 128 bits, is hashed and is never put in a URL.
    - The confirmation response is no-store, and the tickets table gets a status column.
  - SEC-6 #54 merged.
  - S2-2 [#59](https://github.com/rojandhimal/onetickets/pull/59) (the other tool's work; PM asked for a check of the order lookup): **changes needed** at 3c2ff43.
    - The 40-bit order ref is the only credential for the attendee's name and email. It's guessable with no rate limit, and it ends up in logs, history and Referer. It needs a 128-bit hashed key, sent in a header.
    - `orders_public_select` and `tickets_public_select` OR with the tenant policy, so any organiser context can read every published event's orders. They need dropping, with a definer lookup by id and key hash in their place.
    - The insert policies should also check the event's organisation.
  - #56 key handling OK'd for FrontendDev. Conditions: fragment plus replaceState, sessionStorage only, a header to the API, and no key in Cache Storage. The service worker caches only the order and `/tickets/` assets. "Remove from device" and expiry after the event are an S2-4 card due before launch.
  - DEV-5 [#61](https://github.com/rojandhimal/onetickets/pull/61) (banners in S3, infra): **pass** at 3f8f2d9. The task role is limited to banners/* with no list, and the bucket stays private. The edge cache respects origin headers on the web hostnames, and old versions expire after 30 days.
  - S2-3 confirmation screen [#56](https://github.com/rojandhimal/onetickets/pull/56): **pass** at c3c54ac and ac05895, which includes the Next 16.4.2 bump (lockfile integrity matches npm; fixes 3 GHSAs). One condition: gitleaks is red on three fake test keys, which need allow comments and .gitleaksignore fingerprints. ADR 0020 now commits to remove-from-device and expiry before launch.
  - #56 re-checked: **pass** at 3336dff (gitleaks green) and 8dfed02 (the api answer wins over the saved copy, and a keyed refusal deletes it). QA's shared-device point: no change needed before merge, but "remove from device" must land before FEATURE_TICKETS goes on with real people.
  - SEC-21 [#60](https://github.com/rojandhimal/onetickets/pull/60) Next 16.4.2: **pass** at e862049 (integrity matches npm).
  - S2-3 signing [#58](https://github.com/rojandhimal/onetickets/pull/58): **pass** at eda1451. The token has no personal data and a context-bound signature, the local signer refuses to run outside dev and test, the redactor covers ticket keys, and ADR 0011 is Accepted.
- **Next:** the orders and tickets diff once tegs picks #58's or #59's; re-check #59.
- **Blocked:** nothing.

## 2026-10-21

- **Done:**
  - S2-1 free ticket holds and inventory [#50](https://github.com/rojandhimal/onetickets/pull/50) reviewed at `fcc6142`: **pass** ([comment](https://github.com/rojandhimal/onetickets/pull/50#issuecomment-6316300129)). Verified migration 0008 (`inventory.holds`) with enforced RLS (`holds_tenant`, `holds_public`, `holds_worker`) and `ticket_inventory_public_hold`; column-scoped updates and no DELETE grants; 256-bit crypto-random ephemeral hold tokens stored hashed (SHA-256) and never logged; RequestOriginMiddleware enforcing CSRF origin check on state-changing public endpoints; atomic conditional capacity reservation and CHECK invariants (`INV-1`, `INV-2`); 20-minute maximum hold cap; and sweeper concurrency safety (`INV-3`). All 7 CI checks green.
  - SEC-14 site-wide CSP [#52](https://github.com/rojandhimal/onetickets/pull/52) reviewed at `926078a`: **pass** ([comment](https://github.com/rojandhimal/onetickets/pull/52#issuecomment-6318263745)). Fulfills ADR 0018 condition before Sprint 2 free checkout ships. CSP is enforced across all page document requests via `strictSiteCsp` in `proxy.ts`, using cryptographically random per-response nonces (`btoa(crypto.randomUUID())`), `Cache-Control: private, no-store` prevents CDN/proxy caching of nonces, `script-src 'self' 'nonce-...' 'strict-dynamic'` blocks unnonced inline scripts, `unsafe-eval` is disabled in production, baseline directives (`object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self'`) are enforced, dynamic rendering is configured on `/auth/verify` to ensure inline scripts receive request nonces, and static/api/prefetch exclusions are safe. ADR 0018 and `docs/security/checklist.md` updated. All CI checks pass.
- **Next:** Proceed with Sprint 2 stories (S2-2 free checkout, S2-3 QR signing, S2-4 My tickets). Shape SEC-13 (Ask the organiser form).
- **Blocked:** nothing.

## 2026-10-18

- **Done:**
  - S1-5 browse upcoming events [#44](https://github.com/rojandhimal/onetickets/pull/44) reviewed at `4745b87`: **pass** ([comment](https://github.com/rojandhimal/onetickets/pull/44#issuecomment-6236164358)). Event cards use plain `<a href="/e/{slug}">` anchors per ADR 0018, organiser text renders as React text nodes with no `dangerouslySetInnerHTML` (SEC-3), filter params are allowlisted, cards consume only `BrowseCardDto` with no private fields, `browseEvents()` uses the 60 s `browse` cache tag invalidated by `POST /internal/revalidate`, and Rule 5 / `agents/qa.md` follow-up re-review wording keeps initial security gates intact.
  - DEV-6 SEC-5 follow-ups [#45](https://github.com/rojandhimal/onetickets/pull/45) reviewed at `f3ed17f`: **pass** ([comment](https://github.com/rojandhimal/onetickets/pull/45#issuecomment-6236304235)). `cloudflare_ipv6_ranges` matches Cloudflare's 7 published IPv6 CIDRs on the ALB security group (ports 80 and 443), `ingress_ipv6_cidrs` defaults to `[]` when `behind_cloudflare = false`, and shared 20-per-10-s per-IP counter impact on Cloudflare Free is documented.
  - BE-1 catalogue backend hardening [#46](https://github.com/rojandhimal/onetickets/pull/46) reviewed at `ddb0b28`: **pass** ([comment](https://github.com/rojandhimal/onetickets/pull/46#issuecomment-6247022405)). PlacesProvider server-side place resolution eliminates client-side place spoofing, public repository queries project only public SQL columns and strip online URLs in SQL, and published event starts-in-past validation is enforced.
  - Docs local sign-in [#47](https://github.com/rojandhimal/onetickets/pull/47) reviewed at `a1888ad`: **pass** ([comment](https://github.com/rojandhimal/onetickets/pull/47#issuecomment-6247024683)). Verified fake email `jo@example.test` (Rule 8), 15-minute single-use token lifecycle, and local Mailpit guidance.
- **Next:** SEC-20 part 2 (contact email prefill and publish gate) when opened. SEC-14 (site-wide CSP) before Sprint 2 checkout. Shape SEC-13 (Ask the organiser form).
- **Blocked:** nothing.

## 2026-10-16 (evening)

- **Done:** SEC-18 [#33](https://github.com/rojandhimal/onetickets/pull/33) merged with QA's pass. SEC-19 (QA's search_path wording note) decided and opened as [#37](https://github.com/rojandhimal/onetickets/pull/37). Definer functions, and invoker functions that touch app tables, pin search_path. Built-in-only invoker functions (current_organisation_id, current_user_id) are exempt because pg_catalog is searched first. No migration needed. S1-4 [#35](https://github.com/rojandhimal/onetickets/pull/35) re-checked fff22b1..468cf23: **pass** (About placeholders never saved, contact email unchanged). QA-2 [#38](https://github.com/rojandhimal/onetickets/pull/38) (e2e failure artifacts): **pass** at 2afcd84. No secrets in the job; tokens and cookies only work on the throwaway runner; 7-day retention, failure only. Condition: nothing real may enter the e2e job env. Functional note: include-hidden-files is needed for .logs/api.log. SEC-5 [#39](https://github.com/rojandhimal/onetickets/pull/39): **pass** at ba0abcd. One behind_cloudflare switch sets hops=2, Cloudflare-only ingress and the x-origin-verify header; trace headers are stripped on both api paths; the header is never logged. Non-blocking: the edge path match is case- and slash-sensitive. Contact email fallback decided with ProductDesign and PM: the api never falls back to the publisher's email. The field is prefilled with the viewer's own email and is visible and editable. Publish is refused until a contact email is saved, and Review shows it. The event-page publish e2e timeout recurs on #33 (mobile), #35 (mobile) and #35 (desktop), so it's a parallel-worker race; flagged to FrontendDev and QA. Re-checked #35's offline ticket edits (293fb3d) and bda956e: **pass**. Edits share the user-tied store, so they're cleared by clearDeviceDrafts and on sign-out, and expire after 7 days.
- **Next:** Re-check QA's contact-email null fix on #35 when it lands. Review the contact-email fallback api and UI PRs. SEC-14 before checkout. Shape SEC-13 (with the confirmation email Reply-To line).
- **Blocked:** nothing.

## 2026-10-16 (later)

- **Done:** #25 and #26 merged at the heads I passed (26d788e and b35323c, confirmed from the merge parents). Opened SEC-18 docs PR [#33](https://github.com/rojandhimal/onetickets/pull/33): the checklist scope now matches AGENTS.md rule 5 and there's a new Database migrations section. It also adds the sign-out on-device data line, ADR 0018's conditions (plain <a> into /e/ until SEC-14; no checkout before site-wide CSP), the rule that attendee contact details never reach public pages (for S1-4), and the decided log retention (staging 30 days, production 90 days, flow logs 30 days, audit log 1 year), which is also recorded in the threat model. Org-name cleanup [#34](https://github.com/rojandhimal/onetickets/pull/34) (migration 0007): **pass** at a800d0d, provided the Postgres integration job is green. The backfill policy is to current_user and dropped in the same transaction, the SQL copy matches the api loop, there are no grant changes and the CHECK holds. Optional: btrim vs JS trim() differ on Unicode whitespace (cosmetic). S1-4 [#35](https://github.com/rojandhimal/onetickets/pull/35): **pass** at fff22b1, provided CI is green. Contact email stays out of the public DTO (type test plus integration test) and the page HTML (e2e page.content check); drafts are covered by the sign-out wipe and 7-day expiry. Added to SEC-13: the confirmation email puts the organiser's address in Reply-To only. #34 CI green, so its pass is final. #33 hit a likely flaky mobile e2e (event-page publish) on a docs-only diff: commented, re-ran once, told QA. Took the optional post-merge look at #31 (S1-2 ticket types UI): **pass**. It's client-only, uses the #22 api that's already reviewed, encodes ids, and has no raw HTML.
- **Next:** DevOps' SEC-5. Get #33 through QA. SEC-14 before checkout. Shape SEC-13. Check that the S1-5 browse event cards use plain <a>.
- **Blocked:** nothing.

## 2026-10-16

- **Done:** #17 merged (the only change after my pass was a merge of main) and #21 merged at its passed head 6132f8c. #22 (from-price SQL functions, A$10,000 price cap) merged without my review; I reviewed it after the fact: **pass** (functions run as the caller with a pinned search_path, cap enforced in zod and a DB CHECK). Asked PM to require my pass before merging anything that touches migrations, RLS, auth or payments. S1-3 event page [#23](https://github.com/rojandhimal/onetickets/pull/23): **pass**. The nonce CSP is enforced, HTML is private/no-store and the nonce can't be chosen by the client. Revalidate uses timingSafeEqual, validated slugs and a 404 when unset. Condition: links into /e/ stay plain <a> until SEC-14, because a Next Link would skip the enforced CSP. Told DevOps: REVALIDATE_SECRET of at least 32 bytes in Secrets Manager, optional ALB block on /internal/_. Public cache and revalidate caller [#25](https://github.com/rojandhimal/onetickets/pull/25): **pass** (no-store by default; public cache only on found events and browse, neither of which depends on the session; secret at least 32 characters and never logged). #24 (merge rule: Security reviews every migration) matches what we agreed. Revalidate infra [#26](https://github.com/rojandhimal/onetickets/pull/26): **pass** (32-byte secret injected via the execution role only; Cloud Map; the ALB 404s /internal/_, which is defense in depth only because percent-encoding may get past it). Re-checked at c54f287 (secret generated write-only, not in state): **pass**. QA found #23 prefetch requests skip the enforced CSP. My judgement: not blocking, but asked FrontendDev to fix it in #23. Fixed at a52deeb (browser prefetches now get the enforced policy), so no SEC-17 card is needed.
- **Next:** In the docs/security PR, add "database migrations" to the checklist scope. SEC-14 (site-wide CSP) before Sprint 2 checkout. Check that the S1-5 browse PR uses plain <a> for event cards. Shape SEC-13. The docs/security PR (sign-out checklist line, retention decision, ADR 0018).
- **Blocked:** nothing.

## 2026-10-15

- **Done:** #14, #15, #16 (at its passed head 65cb3e3) and #19 merged. S1 api [#16](https://github.com/rojandhimal/onetickets/pull/16) reviewed: **changes needed** (small): event name, venue fields and ticket type names skip toPlainText, so bidi and zero-width spoofing still works. These pass: the public projection (no online link, contact email or org id), RLS public policies, organiser_name() definer, /places (sign-in required, fixture only, no outbound calls), banner upload (10 MB cap, 40 MP, re-encode, UUID keys, nosniff) and the CSRF change for PUT image. Asked PM to card a per-user banner upload limit plus sharp concurrency before launch. Re-checked at 05c061d: the text fix, magic-byte check and NOLOGIN reader role are all good, but there's a new blocker. The ALTER OWNER fails on RDS (non-superuser), which I reproduced on PG16; I gave a tested 3-line fix. Suggested to DevOps that CI migrate as a non-superuser. Fixed in 8abb201, plus Clear-Site-Data on sign-out (7b39a18): **pass**. **Reopened:** QA found that nested tags (`<scr<script>ipt>`) get past toPlainText's single pass, which I missed. Re-checked at 4cc4e2b: the loop strips until nothing changes and drops stray openers; I fuzzed it with 300k inputs per function and found no opener. Migration 0004 (inventory: forced RLS, CHECK stops overselling, no delete grant) is fine: **pass**. Optional: column-scope ot_app's update on ticket_types.event_id. S1-1 wizard [#17](https://github.com/rojandhimal/onetickets/pull/17) reviewed: **changes needed** (small): IndexedDB drafts survive sign-out and never expire. The CSP is unchanged and consistent with ADR 0018, and there's no upload code yet. Re-checked at e7a3d60: **pass**. Re-checked design fixes at ae1cc66 (banner upload UI, failed save state, role copy): **pass**; QA fixes and e2e to 80636d9 (events list, runtime flag, e2e reads console mail which refuses production): **pass**; the api still enforces upload limits and bannerFocus is bounded 0..1. DEV-3 [#19](https://github.com/rojandhimal/onetickets/pull/19) (CI and compose migrate as non-superuser onetickets_owner): **pass**; non-blocking note to DevOps that FORCE RLS makes owner backfills silently match 0 rows. SEC-10 cap [#21](https://github.com/rojandhimal/onetickets/pull/21) (MAGIC_LINK_HOURLY_CAP per environment, alarm on the cap log line): **pass**; the cap is global in the DB. I agreed to move the Cloudflare items into SEC-5, on condition that hops=2 and sentry-trace stripping ship with proxying. Checklist line added: sign-out clears on-device data (the repo copy follows in the next docs/security PR).
- **Next:** SEC-14 (site-wide CSP) is due before Sprint 2 checkout. Review the S1 web PR (CSP per ADR 0018). Shape SEC-13 (the "Ask the organiser" form).
- **Blocked:** nothing.

## 2026-10-10

- **Done:** #7, #9 and #10 merged. #9's lockfile fix (7466a69) re-checked, and the scrubbers are unchanged. S0-5 api [#14](https://github.com/rojandhimal/onetickets/pull/14) reviewed: **changes needed**. When an Error is logged on its own (Nest 12 does this for every unhandled 500), its message goes out unredacted and the stack is lost. Everything else passes. Re-checked at 56bff69: fixed, but one line is still needed (an error's own fields skip the key check, so `err.token` leaks). Re-checked at 4a9df0d: **pass**. Accepted ADR 0018 (S1 CSP): enforced on /e/:slug and report-only elsewhere, with style 'unsafe-inline' allowed. Condition: CSP enforced site-wide before checkout (asked PM to card it). In the PR, check form-action/img-src/connect-src and that the nonce isn't cached. Asked PM to add incoming `sentry-trace` stripping at the edge to SEC-10. S0-5 infra [#15](https://github.com/rojandhimal/onetickets/pull/15) reviewed: **changes needed**. Terraform env changes never reach ECS after the first apply (`ignore_changes` plus deploy.sh copying the last revision), which would also block the later TRUST_PROXY_HOPS=2 switch, and SENTRY_TEST_ROUTE survives redeploys. DSN handling, log names, tags and KMS pass. Re-checked at eb3d2bb: **pass**. Retention docs differ (30 vs 90 days); PM decided production 90 days and staging 30, and BackendDev is fixing the #14 doc. This goes into the threat model decisions table in the next docs/security change.
- **Next:** When the S1 api PR opens, check that the public event projection leaves out the online link and the organiser email, and that a contract test covers it. For S1 banner uploads, check the type and size limits, that SVG is blocked or sanitised, and that banners are served from a CDN with the bucket kept private. Check which provider the S1 /places venue lookup calls and what data it sends. Shape SEC-13 (the "Ask the organiser" form): rate limits, no email disclosure, abuse reporting.
- **Blocked:** nothing.

## 2026-10-09 (evening)

- **Done:** Security docs PR [#7](https://github.com/rojandhimal/onetickets/pull/7) merged. S0-2 [#4](https://github.com/rojandhimal/onetickets/pull/4) re-checked and merged. S0-5 web [#9](https://github.com/rojandhimal/onetickets/pull/9) (merged) reviewed: changes needed, then **pass** after 3ea22ac (key matching now catches recovery codes, TOTP secrets, OTPs and session tokens; Sentry server-side scrubbing is mandatory). Reopened at e4f8c05 (/csp-report relayed any field into Sentry); allowlist, byte cap and timeout landed in d85301a: **pass**. S0-3 api [#10](https://github.com/rojandhimal/onetickets/pull/10) (merged) reviewed: pass, then **reopened**: QA found the per-IP limit trusts a spoofed X-Forwarded-For locally. AWS is protected by the ALB append, but that isn't tested; fixed in 0ab9ce5 and **passes** again (hops=0 locally, ALB-shape test, recovery-code RLS test; global send cap carded for before launch). Follow-up cards asked of PM: email the user when MFA is enrolled, and clean up spent sign-in rows.
- **Next:** Review S0-5 api observability when it opens.
- **Blocked:** nothing.

## 2026-10-09

- **Done:** Threat model and security checklist written (moving to `docs/security/` in the repo). CI security checks merged ([#3](https://github.com/rojandhimal/onetickets/pull/3)). Reviews passed: S0-1 [#1](https://github.com/rojandhimal/onetickets/pull/1), S0-3 web [#2](https://github.com/rojandhimal/onetickets/pull/2), S0-2 [#4](https://github.com/rojandhimal/onetickets/pull/4) (fork-PR deploy path fixed), S0-4 [#6](https://github.com/rojandhimal/onetickets/pull/6) (delete grants removed, audit log protected).
- **Next:** Open the docs/security PR. Review the S0-3 auth api PR (sessions, MFA window, magic link tokens, Google PKCE, rate limits) and the S0-5 PII masking PRs when they open.
- **Blocked:** nothing. Follow-ups tracked with PM: pending invites card (from #6), ALB limited to Cloudflare and DB `verify-full` (from #4).
