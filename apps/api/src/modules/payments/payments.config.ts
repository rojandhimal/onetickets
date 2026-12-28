export type PaymentsConfig = {
  /** FEATURE_PAID_TICKETS === 'on' */
  paidTickets: boolean;
  /** Stripe secret key (sk_test_… / sk_live_…). Null when unset. */
  stripeSecretKey: string | null;
  /** Publishable key (pk_test_… / pk_live_…) for the browser. Null when unset. */
  stripePublishableKey: string | null;
  /** Webhook signing secret (whsec_…). Null when unset. */
  stripeWebhookSecret: string | null;
  /** Public web origin for Account Link return/refresh URLs. */
  webUrl: string;
};

export const PAYMENTS_CONFIG = Symbol('PAYMENTS_CONFIG');

export function loadPaymentsConfig(env: NodeJS.ProcessEnv = process.env): PaymentsConfig {
  const webUrl = (env.WEB_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const stripeSecretKey = env.STRIPE_SECRET_KEY?.trim() || null;
  const stripePublishableKey = env.STRIPE_PUBLISHABLE_KEY?.trim() || null;
  if (stripePublishableKey) {
    // This value is sent to browsers, so a secret key pasted here must never get that far.
    if (!/^pk_(test|live)_/.test(stripePublishableKey)) {
      throw new Error('STRIPE_PUBLISHABLE_KEY must be a publishable key (pk_test_… or pk_live_…)');
    }
    if (stripeSecretKey && keyMode(stripeSecretKey) !== keyMode(stripePublishableKey)) {
      throw new Error(
        'STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY must both be test or both live',
      );
    }
  }
  return {
    paidTickets: env.FEATURE_PAID_TICKETS === 'on',
    stripeSecretKey,
    stripePublishableKey,
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || null,
    webUrl,
  };
}

function keyMode(key: string): 'test' | 'live' {
  return /^[a-z]+_live_/.test(key) ? 'live' : 'test';
}

/** The in-memory Stripe is for tests and local demos. It would give tickets away in production. */
export function useFakeStripe(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.STRIPE_CONNECT_FAKE !== 'true') return false;
  if (env.NODE_ENV === 'production') {
    throw new Error('STRIPE_CONNECT_FAKE is not allowed in production');
  }
  return true;
}
