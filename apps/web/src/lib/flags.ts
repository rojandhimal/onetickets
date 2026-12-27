// Server-side feature flags, read per request so staging and production can differ without a
// rebuild. Unfinished features stay off until their story ships (Definition of Done).

/** S1-1 create-event wizard. Until it's on, the organiser home shows templates as coming soon. */
export function isEventWizardEnabled(): boolean {
  return process.env.FEATURE_EVENT_WIZARD === 'true';
}

/**
 * Event pages show the organiser's banner (design 2, `showBanner`). On by default while tegs
 * decides; `false` shows the template colour block instead.
 */
export function isEventBannerShown(): boolean {
  return process.env.FEATURE_EVENT_BANNER !== 'false';
}

/** Booking arrives in Sprint 2. Until then the event page's bar says tickets open soon. */
export function isBookingEnabled(): boolean {
  return process.env.FEATURE_BOOKING === 'true';
}

/**
 * S2-3 ticket screen (`/tickets/:orderId`): the confirmation and ticket stubs. Off until the
 * tickets api and checkout (S2-2) ship.
 */
export function isTicketsEnabled(): boolean {
  return process.env.FEATURE_TICKETS === 'true';
}

/**
 * S2-4 attendee portal (`/my-tickets`): find your tickets, attendee session, Upcoming/Past tabs.
 * Off until S2-4 ships.
 */
export function isAttendeeTicketsEnabled(): boolean {
  return process.env.FEATURE_ATTENDEE_TICKETS === 'true';
}

/**
 * S3-1 door staff flows on the web app (`/invite`, `/door`, organiser check-in invite).
 * Pair with the api's FEATURE_MEMBER_INVITES (invite accept) and FEATURE_CHECK_IN (scan).
 */
export function isDoorCheckInEnabled(): boolean {
  return process.env.FEATURE_DOOR_CHECK_IN === 'true';
}

/** SEC-7 pending invites UI (organiser invite form). Must match the api flag. */
export function isMemberInvitesEnabled(): boolean {
  return process.env.FEATURE_MEMBER_INVITES === 'true';
}

/**
 * SEC-13 "Ask the organiser" form on the public event page. Must match the api's
 * FEATURE_ASK_ORGANISER (exactly `true`).
 */
export function isAskOrganiserEnabled(): boolean {
  return process.env.FEATURE_ASK_ORGANISER === 'true';
}

/**
 * S4 paid tickets / Connect UI. Must match the api's FEATURE_PAID_TICKETS (`on`, not `true`).
 * The Connect status endpoint also returns featureEnabled=false when the api flag is off.
 */
export function isPaidTicketsEnabled(): boolean {
  return process.env.FEATURE_PAID_TICKETS === 'on';
}

/** Pages that carry the Turnstile widget (SEC-10). Only these get Cloudflare in their CSP. */
export const TURNSTILE_PATHS: readonly string[] = ['/signin', '/signup'];

/**
 * SEC-10 Turnstile on sign-in. The site key when it's on, else null. The api checks the token
 * only when it has the matching TURNSTILE_ENABLED and secret, so turn both on together.
 */
export function turnstileSiteKey(): string | null {
  if (process.env.TURNSTILE_ENABLED !== 'true') return null;
  const key = process.env.TURNSTILE_SITE_KEY;
  if (!key) throw new Error('TURNSTILE_ENABLED=true needs TURNSTILE_SITE_KEY');
  return key;
}
