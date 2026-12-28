/**
 * Inventory & Hold configuration (ADR 0007, S2-1, S2-2).
 * Holds expire after 10 minutes (600s), renew every 5 minutes (300s) on activity,
 * and may be kept for a maximum of 20 minutes (1200s) from creation.
 */
export const HOLD_DURATION_SECONDS = 600;
export const MAX_HOLD_DURATION_SECONDS = 1200;
/** Before each payment attempt the holds must have this long left, extended if need be. */
export const PAYMENT_WINDOW_SECONDS = 120;
/** The one extension while the buyer confirms with their bank. */
export const BANK_CHECK_SECONDS = 300;
/** Once Stripe has the payment, stock stays put for this long while its webhook arrives. */
export const PAYMENT_SETTLE_SECONDS = 900;
/** Payment attempts can't keep a hold past this age, so nobody can sit on stock by failing. */
export const MAX_PAYMENT_HOLD_SECONDS = 1800;
export const HOLD_RENEW_INTERVAL_SECONDS = 300;
