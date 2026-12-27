import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isAskOrganiserEnabled,
  isAttendeeTicketsEnabled,
  isDoorCheckInEnabled,
  isMemberInvitesEnabled,
  turnstileSiteKey,
} from './flags';

describe('isAttendeeTicketsEnabled (S2-4)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is off by default, and only on when FEATURE_ATTENDEE_TICKETS is exactly true', () => {
    expect(isAttendeeTicketsEnabled()).toBe(false);
    vi.stubEnv('FEATURE_ATTENDEE_TICKETS', '1');
    expect(isAttendeeTicketsEnabled()).toBe(false);
    vi.stubEnv('FEATURE_ATTENDEE_TICKETS', 'true');
    expect(isAttendeeTicketsEnabled()).toBe(true);
  });
});

describe('door check-in flags (S3-1)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('keeps door UI and member invites off until exactly true', () => {
    expect(isDoorCheckInEnabled()).toBe(false);
    expect(isMemberInvitesEnabled()).toBe(false);
    vi.stubEnv('FEATURE_DOOR_CHECK_IN', 'true');
    vi.stubEnv('FEATURE_MEMBER_INVITES', 'true');
    expect(isDoorCheckInEnabled()).toBe(true);
    expect(isMemberInvitesEnabled()).toBe(true);
  });
});

describe('isAskOrganiserEnabled (SEC-13)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is off unless FEATURE_ASK_ORGANISER is exactly true', () => {
    expect(isAskOrganiserEnabled()).toBe(false);
    vi.stubEnv('FEATURE_ASK_ORGANISER', 'on');
    expect(isAskOrganiserEnabled()).toBe(false);
    vi.stubEnv('FEATURE_ASK_ORGANISER', 'true');
    expect(isAskOrganiserEnabled()).toBe(true);
  });
});

describe('turnstileSiteKey (SEC-10)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is off by default, and off for anything but exactly true', () => {
    vi.stubEnv('TURNSTILE_SITE_KEY', '1x00000000000000000000AA');
    expect(turnstileSiteKey()).toBeNull();
    vi.stubEnv('TURNSTILE_ENABLED', '1');
    expect(turnstileSiteKey()).toBeNull();
  });

  it('gives the site key when on, and refuses to run on without one', () => {
    vi.stubEnv('TURNSTILE_ENABLED', 'true');
    vi.stubEnv('TURNSTILE_SITE_KEY', '1x00000000000000000000AA');
    expect(turnstileSiteKey()).toBe('1x00000000000000000000AA');
    vi.stubEnv('TURNSTILE_SITE_KEY', '');
    expect(() => turnstileSiteKey()).toThrow('TURNSTILE_SITE_KEY');
  });
});
