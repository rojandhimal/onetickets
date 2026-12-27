import { z } from 'zod';

/** Organiser Stripe Connect status for the payouts card (S4-1 / handoff-s4). */
export const CONNECT_STATES = ['not_started', 'pending', 'ready'] as const;
export type ConnectState = (typeof CONNECT_STATES)[number];

export interface ConnectStatusDto {
  /** True when FEATURE_PAID_TICKETS=on on the API. */
  featureEnabled: boolean;
  state: ConnectState;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  /** Last four of the connected bank account when Stripe has one; null otherwise. */
  bankLast4: string | null;
  bankName: string | null;
}

/** Body for creating an Express Account Link (opens Stripe hosted onboarding). */
export const connectAccountLinkBody = z.object({
  /**
   * Relative path on the web app to return to after Stripe (must start with `/`).
   * Example: `/organiser/events/new/tickets?draft=…`
   */
  returnPath: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .regex(/^\//, 'returnPath must be a path starting with /'),
});
export type ConnectAccountLinkBody = z.infer<typeof connectAccountLinkBody>;

export interface ConnectAccountLinkDto {
  /** Stripe-hosted onboarding URL; open in a new tab. */
  url: string;
}
