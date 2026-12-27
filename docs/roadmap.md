# Roadmap

Two-week sprints, with a demo to real organisers at the end of each. The dates below are the
planned calendar: once every story is merged and QA accepts a sprint, the next sprint starts
straight away (tegs, 10 October). Free tickets and check-in ship before paid checkout, so real
events can use OneTickets early. Launch is planned for May 2027 in Sydney and Melbourne.

| Sprint | Dates                                                | Goal                                                                   |
| ------ | ---------------------------------------------------- | ---------------------------------------------------------------------- |
| 0      | 8 Oct to 13 Nov 2026                                 | Foundations: repo, CI, sign-up, organisations and roles, observability |
| 1      | 16 to 27 Nov                                         | Publish and browse: event wizard, free ticket types, event page        |
| 2      | 30 Nov to 11 Dec                                     | Free tickets: holds, free checkout, signed QR tickets, My tickets      |
| Buffer | 14 to 18 Dec                                         | Fix live-event bugs, synthesise interviews                             |
| Break  | 21 Dec to 1 Jan                                      | Team off                                                               |
| 3      | 4 to 15 Jan 2027 (started early 13 Dec; done 14 Dec) | Check-in: door scanner, offline mode, live count                       |
| 4      | 18 to 29 Jan                                         | Paid tickets: Stripe Connect, pricing, wallets, webhook                |
| 5      | 1 to 12 Feb                                          | Receipts and refunds: tax invoices, refunds, cancellations, disputes   |
| 6      | 15 to 26 Feb                                         | Organiser dashboard: sales, attendees, CSV, safe edits                 |
| 7      | 1 to 12 Mar                                          | Get paid: payouts, settlement, reconciliation, admin                   |
| 8      | 15 to 26 Mar                                         | Wallet passes, share kit, Companion Card, WCAG audit                   |
| 9      | 29 Mar to 9 Apr                                      | Big night: waiting room, bot protection, load test, runbook            |
| 10     | 12 to 23 Apr                                         | Launch readiness: pen test, legal, restore drill, go/no-go             |
| Launch | May 2027                                             | Public launch                                                          |

## Current progress: Sprint 4 in progress

QA accepted Sprint 0 (15 Oct), Sprint 1 (18 Oct), Sprint 2 (15 Nov; acceptance e2e #95 merged
13 Dec) and Sprint 3 (14 Dec; [sprint-3-acceptance.md](../project/qa/sprint-3-acceptance.md),
#116). Rolling rule from tegs: the next sprint starts as soon as QA accepts, without waiting for
the planned calendar date. Sprint 3 (check-in) started early on 13 Dec 2026 and closed on 14 Dec 2026.

Sprint 3 shipped on `main`: door-staff invites (S3-1), online QR check-in with INV-6 (S3-2), offline
pack and sync (S3-3), name search (S3-4), and live counts on the door header and organiser Check-in
tab (S3-5). Design: [handoff-s3.md](../project/design/handoff-s3.md). Feature flags gate the surface
(`FEATURE_CHECK_IN`, `FEATURE_DOOR_CHECK_IN`, `FEATURE_MEMBER_INVITES`). Continuous camera scan and
VoiceOver on device remain staging demos — local CI covers the paste/token path, not a physical
camera stream.

Sprint 4 (paid tickets) is in progress. S4-1 Stripe Connect onboarding merged in #130 behind
`FEATURE_PAID_TICKETS`; S4-2 fee calculation is next. Live Stripe setup and decisions R4/R5 remain
with tegs, and development continues with the documented defaults. AWS remains unapplied. Staging deferrals (real email, Google OAuth, 4G perf, edge checks)
carry forward. Buffer-week interview synthesis (RES-1) stays with tegs.

<!-- ci-nudge: format verified -->
