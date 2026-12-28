# Payments (Stripe Connect)

Express Connect onboarding for organisers so they can sell paid tickets (S4-1). Card charges and
webhooks for PaymentIntents land in S4-3 / S4-4.

## Responsibilities

- Stores Connect account id and charge/payout readiness on `identity.organisations`.
- Creates Express accounts and Account Links; on `account.updated`, verifies the signature,
  re-fetches the Account, then applies the snapshot.
- Does not take card payments (S4-3) or post ledger journals (S4-4).

## Public surface

| Export              | What it does                         |
| ------------------- | ------------------------------------ |
| `PaymentsModule`    | Controllers and providers            |
| `ConnectService`    | Status, Account Link, webhook apply  |
| `ConnectRepository` | Org Connect columns + publish helper |

## HTTP endpoints

See [docs/api/connect.md](../api/connect.md).

## Data

Columns on `identity.organisations` (migration `0016_stripe_connect.sql`): `stripe_account_id`,
`stripe_charges_enabled`, `stripe_payouts_enabled`, `stripe_details_submitted`,
`stripe_bank_last4`, `stripe_bank_name`, `stripe_updated_at`. Webhook updates go through
`identity.apply_stripe_connect_snapshot` (security definer).

## Configuration

| Variable                | Required            | Local value             | What it does                  |
| ----------------------- | ------------------- | ----------------------- | ----------------------------- |
| `FEATURE_PAID_TICKETS`  | no                  | unset / `on`            | Gates Connect and paid prices |
| `STRIPE_SECRET_KEY`     | for live onboarding | `sk_test_…`             | Stripe API                    |
| `STRIPE_WEBHOOK_SECRET` | for webhooks        | `whsec_…`               | Signature verify              |
| `STRIPE_CONNECT_FAKE`   | tests               | `true`                  | In-memory gateway, no network |
| `WEB_URL`               | yes                 | `http://localhost:3000` | Account Link return origin    |

## Pricing

Fees and all-in prices are described in [pricing](pricing.md). S4-3 must charge the total from the
same `calculatePricing()` function.

## Decisions

- [ADR 0010](../adr/0010-stripe-connect-organiser-is-seller.md) — Express + destination charges.
- [ADR 0012](../adr/0012-free-tickets-before-paid.md) — free before paid.

## Known limits and follow-ups

- S4-3 Payment Element; S4-4 `payment_intent.succeeded` on the same webhook
  route; tegs still needs a Connect platform account and R4/R5 answers for live launch.
