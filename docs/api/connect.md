# Stripe Connect API

Module: `apps/api/src/modules/payments`. Contracts: `packages/shared/src/api/connect.ts`.
ADR: [0010](../adr/0010-stripe-connect-organiser-is-seller.md). Story: S4-1.

| Method and path                                | Access                    | Body                   | Success                  |
| ---------------------------------------------- | ------------------------- | ---------------------- | ------------------------ |
| `GET /organisations/:id/connect`               | `viewMoney`               | none                   | 200 `ConnectStatusDto`   |
| `POST /organisations/:id/connect/account-link` | `managePayouts` (+ MFA)   | `{ returnPath }`       | 200 `{ url }`            |
| `POST /webhooks/stripe`                        | public (Stripe-Signature) | raw Stripe event bytes | 200 `{ received: true }` |

Paid tickets and Connect stay behind `FEATURE_PAID_TICKETS=on`. Off: status returns
`featureEnabled: false`; account-link returns 404 `paid_tickets_disabled`.

## Status (S4-1)

`state` is `not_started` (no Express account), `pending` (account exists, charges not enabled),
or `ready` (charges enabled). When ready, `bankLast4` / `bankName` are filled from Stripe when
known (for the "Payouts set up: ••• 4821, ANZ" card).

## Account Link

Creates an Express account on first use, then a Stripe Account Link. `returnPath` must be a
relative path on `WEB_URL` (open the URL in a new tab). Without `STRIPE_SECRET_KEY`, the API
returns 503 `stripe_not_configured`.

## Webhook

`account.updated` verifies `Stripe-Signature` on the raw body (SEC-2), **re-fetches** the Account
from Stripe, then updates Connect columns via `identity.apply_stripe_connect_snapshot` (no user
session). Nest enables `rawBody` so the signature is verified on the exact bytes.

## Publish gate

When an event has any `priceCents > 0` ticket type, publish requires `charges_enabled` or the API
returns 422 `not_ready` with `missing: ["payouts", …]`.
