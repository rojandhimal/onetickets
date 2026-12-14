export type PaymentsConfig = {
  /** FEATURE_PAID_TICKETS === 'on' */
  paidTickets: boolean;
  /** Stripe secret key (sk_test_… / sk_live_…). Null when unset. */
  stripeSecretKey: string | null;
  /** Webhook signing secret (whsec_…). Null when unset. */
  stripeWebhookSecret: string | null;
  /** Public web origin for Account Link return/refresh URLs. */
  webUrl: string;
};

export const PAYMENTS_CONFIG = Symbol('PAYMENTS_CONFIG');

export function loadPaymentsConfig(env: NodeJS.ProcessEnv = process.env): PaymentsConfig {
  const webUrl = (env.WEB_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  return {
    paidTickets: env.FEATURE_PAID_TICKETS === 'on',
    stripeSecretKey: env.STRIPE_SECRET_KEY?.trim() || null,
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || null,
    webUrl,
  };
}
