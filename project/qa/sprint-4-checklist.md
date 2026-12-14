# Sprint 4 QA checklist: buy a paid ticket

Owner: QA thread. Sources: the acceptance criteria in the [MVP sprint backlog](https://claude.ai/code/artifact/908caae3-7868-4e89-9a10-4da3f5d376ae), the design handoff [handoff-s4.md](/project/design/handoff-s4.md) (canvas v20), [ADR 0009](/docs/adr/0009-money-in-integer-cents.md), [ADR 0010](/docs/adr/0010-stripe-connect-organiser-is-seller.md), [ADR 0011](/docs/adr/0011-signed-offline-qr-tickets.md), [test-strategy.md](test-strategy.md) INV-7..INV-10, and the Definition of Done in [CONTRIBUTING.md](/CONTRIBUTING.md). Scaffolded on 14 Dec 2026 while S4 stories ship. Statuses: ⬜ not run, ✅ passed, ❌ failed, ⏸ needs staging.

Stories in flight (fill evidence as each lands on `main`): S4-1 Connect, S4-2 fee calculator (INV-10), S4-3 paid checkout (SEC-1, ARCH-1), S4-4 webhook confirm (INV-7..INV-9, SEC-2).

## Assumptions and gates (do not skip)

- **`FEATURE_PAID_TICKETS` defaults off.** Paid prices, Connect onboarding UI and paid checkout must stay gated until tegs turns the flag on for staging/production. With the flag unset, paid paths must refuse or hide cleanly (no half-open catalogue).
- **Fake Stripe for CI.** Integration and e2e use the in-memory gateway (`STRIPE_CONNECT_FAKE=true` / equivalent payment fake). No live Stripe network calls in CI. Real Connect / Payment Element / Radar checks are ⏸ staging once tegs has a platform account.
- **R4 (tegs):** Stripe may limit how long Australian payouts can be held until after an event. Accept Connect + charge flows against Express test accounts; do not fail Sprint 4 acceptance on post-event payout timing until tegs closes R4.
- **R5 (tegs):** GST treatment of the processing fee is unconfirmed. Until the accountant answers, use the architecture example: A$50.00 ticket with fees passed on → buyer pays **A$53.35** / fees **A$3.35** / organiser gets **A$50.00**. Re-check INV-10 numbers if R5 changes the split.

Every story must meet the Definition of Done:

- CI runs against real Postgres with enforced RLS.
- Screens work at 375 px, by keyboard and with a screen reader. axe at 375 and 1280 px is enforced by e2e, with no horizontal scrolling and no CSP violation.
- The module boundary rule passes (`./scripts/check-boundary-rule.sh`).
- Money / inventory changes come with invariant tests (INV-7..INV-10 as applicable).
- Unfinished work sits behind a runtime feature flag (`FEATURE_PAID_TICKETS`; Turnstile may share `TURNSTILE_ENABLED`).
- Repo documentation is updated in the same PR (`docs/backend/payments.md`, Connect/checkout API docs, env tables).

"Auto" means a test in CI; the layer is in brackets. Evidence columns stay empty until the story PR is reviewed and/or Sprint 4 acceptance runs on `main`.

---

## S4-1 Stripe Connect onboarding

| #   | Check                                                                                                                                                                                                                          | How                                                                 | Status | Evidence |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------ | -------- |
| 1.1 | **Paid without payouts:** Choosing Paid on a ticket type with no charge-ready Stripe account shows "Set up payouts to sell paid tickets", what Stripe will ask for (ABN, ID, bank), ~5 minutes, and "Set up payouts with Stripe". | Auto (e2e artboard 8 / `paidTickets` on, `payoutsPending`)          | ⬜     |          |
| 1.2 | **External onboarding:** CTA opens Express hosted onboarding in a new tab (external-link affordance). Copy: "We never see your bank details." Organiser can keep building the event.                                           | Auto (e2e) + code review of Account Link return URLs                | ⬜     |          |
| 1.3 | **Charges enabled:** After return with charges enabled, card shows "Payouts set up: ••• {last4}, {bank}" from Stripe snapshot fields.                                                                                          | Auto (integration apply snapshot; e2e `payoutsReady`)               | ⬜     |          |
| 1.4 | **Incomplete Stripe:** If Stripe still needs something, keep the card with "Finish setting up with Stripe".                                                                                                                    | Auto (e2e / integration details_submitted false)                    | ⬜     |          |
| 1.5 | **Publish blocked:** Review step requires "Payouts set up"; publish blocked with "Finish setting up payouts to publish paid tickets." / "Stripe still needs your ID" as designed.                                               | Auto (e2e review step; integration publish guard)                   | ⬜     |          |
| 1.6 | **Webhook account.updated:** Signature verified; Account re-fetched before applying snapshot (no trust of webhook body alone).                                                                                                 | Auto (integration signed webhook + fake gateway)                    | ⬜     |          |
| 1.7 | **Feature flag & docs:** Path gated by `FEATURE_PAID_TICKETS` (default off); `STRIPE_CONNECT_FAKE` drives CI; docs/env updated.                                                                                                | Auto (unit flags) + review                                          | ⬜     |          |

---

## S4-2 Fee calculator and all-in pricing (INV-10)

| #   | Check                                                                                                                                                                                                 | How                                                                              | Status | Evidence |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------ | -------- |
| 2.1 | **Price field:** "A$" prefix; hint "In Australian dollars, before fees."                                                                                                                              | Auto (e2e tickets step with `paidTickets` on)                                    | ⬜     |          |
| 2.2 | **Calculator (fees passed on, default):** Marigold-tint block shows Buyer pays (all-in, incl. GST), Fees, You get per ticket. A$50.00 → A$53.35 / A$3.35 / A$50.00 until R5 revises.                    | Auto (unit pricing; e2e numbers)                                                 | ⬜     |          |
| 2.3 | **Absorb fees:** "I'll absorb the fees" swaps the numbers; organiser net drops, buyer all-in matches face price path.                                                                                 | Auto (unit + e2e)                                                                | ⬜     |          |
| 2.4 | **INV-10 one pricing function:** Money is whole cents (`Cents` / `bigint`); every displayed price (cards, event page, checkout, receipts) comes from the shared pricing function as the all-in figure. | Auto (unit/property: buyer total = parts; organiser net + platform = buyer total) | ⬜     |          |
| 2.5 | **No float money:** Property / mutation tests reject float maths; import/boundary keeps callers on the shared helper.                                                                                 | Auto (unit + lint/import check if present)                                       | ⬜     |          |

---

## S4-3 Pay by card, Apple Pay or Google Pay (SEC-1, ARCH-1)

| #   | Check                                                                                                                                                                                                                                             | How                                                                    | Status | Evidence |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------ | -------- |
| 3.1 | **One-screen paid checkout:** Same layout pattern as free checkout. Rows show "A$53.35 each, all-in". Email hint: "Tickets and your tax invoice go here." Works at 375 and 1280 px with axe.                                                       | Auto (e2e artboard 3b)                                                 | ⬜     |          |
| 3.2 | **Payment Element:** Stripe Payment Element via Appearance API (radius 12, border #8A8A9A 1.5 px, focus ink, Figtree 16). Wallets first (device-supported Apple Pay then Google Pay), then "or pay by card", then card fields.                     | Code + e2e with fake Stripe / Stripe test mode staging                 | ⬜     |          |
| 3.3 | **Lock line:** "Card details go straight to Stripe. OneTickets never sees them." No PAN pattern reaches our API bodies.                                                                                                                           | Auto (integration request body guard) + review                         | ⬜     |          |
| 3.4 | **Summary & total:** Line items, booking fees, Total; "Includes GST. This is the price you saw on the event page." Total equals event-page all-in × quantity. Primary CTA "Pay A${total}".                                                        | Auto (e2e total match)                                                 | ⬜     |          |
| 3.5 | **ARCH-1 seller line:** Above the button: "Sold by {legal name} (ABN {abn}). OneTickets takes payment on their behalf; your card statement will show {descriptor}." plus refund policy summary/link. PI created with `on_behalf_of` + destination. | Auto (integration PI params; e2e seller copy)                          | ⬜     |          |
| 3.6 | **declined:** Card field error `role="alert"` with decline-specific copy; focus to card number; no charge.                                                                                                                                        | Auto (e2e / unit decline map with fake Stripe)                         | ⬜     |          |
| 3.7 | **threeDS:** Dialog "Confirm with your bank"; hold extended once; Stripe 3DS frame; cancel returns to choose another way.                                                                                                                         | Auto (e2e fake challenge) / ⏸ staging                                  | ⬜     |          |
| 3.8 | **paying:** Button "Paying A${total}…", `aria-disabled="true"`, ignores repeats; success → confirmation.                                                                                                                                          | Auto (e2e)                                                             | ⬜     |          |

---

## SEC-1 Card-testing defences (folded into S4-3)

| #   | Check                                                                                                                                                                      | How                                              | Status | Evidence |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------ | -------- |
| S1.1 | **Turnstile (challenge):** Invisible on load; managed widget only when Cloudflare asks; wallets not blocked if Turnstile already passed.                                  | Auto (e2e `challenge` lever) + ⏸ staging         | ⬜     |          |
| S1.2 | **Rate limits:** Per IP, email or card fingerprint → top alert "Too many payment attempts… wait 10 minutes…"; CTA `aria-disabled` "Try again in 10 minutes"; hold kept.     | Auto (integration rate limit; e2e `tooMany`)     | ⬜     |          |
| S1.3 | **Radar / decline-spike:** Radar rules documented or configured for test mode; decline-spike alert path exists (may be ⏸ staging/ops).                                    | Review + ⏸ staging                               | ⬜     |          |

---

## S4-4 Webhook confirms the order (INV-7..INV-9)

| #   | Check                                                                                                                                                                                                                          | How                                                                 | Status | Evidence |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------ | -------- |
| 4.1 | **Finishing up…:** After successful payment, confirmation shows stubs with "Finishing up…" in place of QR for up to 60 s, then QR once webhook fulfilment completes.                                                           | Auto (e2e with delayed fake webhook)                                | ⬜     |          |
| 4.2 | **Late stock failure:** If payment cannot be honoured, refund path + confirmation "Sorry, those tickets sold out while you were paying. We've refunded A${amount}…" with link back to the event.                               | Auto (integration + e2e)                                            | ⬜     |          |
| 4.3 | **INV-7 paid once:** Unique PaymentIntent id; delivering `payment_intent.succeeded` twice (and in parallel) yields one paid order, one ticket set, one journal.                                                                | Auto (concurrency integration)                                      | ⬜     |          |
| 4.4 | **INV-8 ledger balances:** Journals balance (debits = credits) and are append-only; unbalanced post fails; UPDATE/DELETE on posted lines denied.                                                                               | Auto (integration ledger invariants)                                | ⬜     |          |
| 4.5 | **INV-9 single transaction:** Paid order, hold conversion, ticket issue and journal commit together; injected failure after each step leaves nothing half-written.                                                             | Auto (integration failure injection)                                | ⬜     |          |

---

## SEC-2 Webhook verification (folded into S4-4)

| #   | Check                                                                                                                                                | How                                              | Status | Evidence |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------ | -------- |
| S2.1 | **Raw-body signature:** `Stripe-Signature` verified on the raw request body; tampered or missing sig → 4xx, no fulfilment.                          | Auto (integration)                               | ⬜     |          |
| S2.2 | **Re-fetch PaymentIntent:** Before fulfilling, server re-fetches the PI from Stripe (fake gateway in CI) and uses that snapshot, not webhook JSON alone. | Auto (integration)                            | ⬜     |          |

---

## Prerequisites & security / tenancy gates

| #   | Check                                                                                                                                     | How                                    | Status | Evidence |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------ | -------- |
| P.1 | **`FEATURE_PAID_TICKETS` off by default** on api/web; CI and local docker leave it unset unless a test explicitly enables it.             | Auto (unit/config) + review            | ⬜     |          |
| P.2 | **Fake Stripe in CI:** `STRIPE_CONNECT_FAKE` (and payment fake) so Connect/webhook/checkout tests never call live Stripe.                  | Auto (integration env)                 | ⬜     |          |
| P.3 | **Tenancy / RLS:** Org A cannot read or mutate Org B Connect fields, PaymentIntents metadata, or paid orders.                             | Auto (integration RLS)                 | ⬜     |          |
| P.4 | **PII / SAQ A:** No card PAN/CVC in our DB, logs or API; QR tokens still carry no name/email (ADR 0011).                                   | Auto (integration + log redaction)     | ⬜     |          |
| P.5 | **Boundaries & format:** `pnpm format:check`, lint, typecheck, boundary rule, unit + integration green for paid modules.                  | Local / CI                             | ⬜     |          |
| P.6 | **Docs:** payments/Connect/checkout env and API docs cover flag, fake Stripe, webhooks, and `on_behalf_of`.                               | Review                                 | ⬜     |          |
| P.7 | **R4 / R5:** Checklist numbers use A$50→A$53.35 until R5 closes; payout-hold timing (R4) deferred — note outcome in acceptance write-up. | Review / tegs                          | ⬜     |          |

---

## Sprint 4 demo run

Evidence empty until acceptance on `main` (or staging with flag on).

- [ ] With `FEATURE_PAID_TICKETS=on` and fake or test-mode Stripe: organiser sets up payouts → returns with bank last4 → publishes a paid event.
- [ ] Ticket price A$50 shows all-in A$53.35 on tickets step, event page and checkout (fees passed on).
- [ ] At 375 px: complete paid checkout (card via Payment Element / fake); seller line and Pay total match.
- [ ] Confirmation shows "Finishing up…" then QR; email/tax-invoice path as implemented.
- [ ] Replay `payment_intent.succeeded` → still one order (INV-7).
- [ ] Force too-many / declined / 3DS levers (or staging equivalents) and confirm copy + a11y.
- [ ] Flag off: paid UI and APIs stay closed.
