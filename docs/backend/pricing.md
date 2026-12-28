# Fee calculator and all-in pricing

S4-2, INV-10, [ADR 0009](../adr/0009-money-in-integer-cents.md). Paid tickets are behind the
runtime flag `FEATURE_PAID_TICKETS=on`, off by default.

## One pricing function

`calculatePricing()` in `packages/shared/src/pricing.ts` computes every ticket price, fee and GST
amount on the api. It takes one ticket, a quantity, or several lines, and uses BigInt arithmetic.
Each fee is rounded to the nearest cent, halves up. The web app displays the amounts the api
returns; ESLint refuses imports of `calculatePricing()` in the web app.

## Fee schedule

The fee schedule below is **provisional**. The repository records the architecture example
(A$50.00 ticket → A$53.35 all-in, A$3.35 fees, organiser gets A$50.00) but not the underlying rates,
which were in the external architecture document. Confirm these rates with tegs before turning on
paid tickets for buyers.

| Part                   | Provisional rate, per paid ticket | A$50.00 ticket |
| ---------------------- | --------------------------------- | -------------- |
| OneTickets booking fee | 4% of the face price              | A$2.00         |
| GST on the booking fee | 10% of the booking fee            | A$0.20         |
| Card processing        | 1.7% of the face price + A$0.30   | A$1.15         |
| Total fees             |                                   | A$3.35         |

R5, whether GST also applies to the processing fee, is unconfirmed. Until the accountant answers,
no additional GST is added to processing, so the example stays A$50.00 → A$53.35.

- The organiser's face price includes GST. It is 0 (free) or up to 1,000,000 cents (A$10,000), in
  AUD.
- Free tickets have no fees.
- Fees are passed on to the buyer by default. With `absorbFees: true`, the buyer pays the face
  price and the organiser gets the face price minus fees. If absorbed fees exceed the face price,
  the api refuses the ticket with `422 fees_exceed_price`.
- Fees are per ticket. Two A$50.00 tickets with fees passed on cost A$106.70.

## Storage

Migration `0017_ticket_pricing.sql` adds `absorb_fees` (default false) and `currency` (`AUD`) to
`catalogue.ticket_types`. The existing `price_cents` remains a bounded integer so the previous api
can still read it after a rollback. Price and fee-choice changes are recorded in
`identity.audit_events` as `ticket_type.price_changed`.

`catalogue.from_price_candidates()` returns the cheapest base price for each fee mode among the
types on sale, or among all visible types when none is on sale. The api prices those candidates
and takes the lowest all-in price. The old `catalogue.from_price_cents()` remains for rollback.

## Flag off

The api refuses paid ticket types, publishing events with paid tickets, pricing previews and
checkout quotes. Public pages hide paid ticket types, and an event with only paid types returns 404. Public caches can keep an earlier response for up to their documented cache time after the
flag changes. Free tickets continue to work.

## Checkout and receipts

`POST /public/orders` still issues only free tickets. It refuses any paid ticket with
`422 payment_required` and rolls back. A trigger locks the ticket type's inventory row when its
price or fee choice changes, serialising that change with checkout.

The database enforces the same rule for every api version, whatever the flag says. Triggers in
migration 0017 on `ticketing.tickets` and `inventory.holds` refuse to issue, reserve or renew a
ticket type with a price above 0 (`check_violation`, constraint `paid_tickets_require_payment`).
So rolling back to an api that doesn't check the price can't give paid tickets away: its checkout
fails and rolls back. Free tickets issued before a price change can still be signed, and holds
made before it can still be released or swept. S4-3/S4-4 must replace the ticket trigger's check
with one for a verified payment, in a new migration, before issuing paid tickets.

Each order stores the buyer's price at booking in `checkout.orders`: `currency`,
`ticket_price_cents`, `buyer_fees_cents` and `buyer_pays_cents` (bigint). The ticket screen and
confirmation email show that stored all-in total while the flag is on, and always for a paid
order. Later changes to the ticket or fee schedule do not change an existing receipt. Paid
checkout, the full fee breakdown for invoices and the ledger follow in S4-3, S4-4 and S5.

## API

See [events API](../api/events.md) for the organiser preview and the public checkout quote.
