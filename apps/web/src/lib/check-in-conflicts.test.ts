import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acknowledgeCheckInConflict,
  loadDismissedConflicts,
  rememberDismissedConflict,
} from './check-in-conflicts';

const USER = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const EVENT = '33333333-3333-4333-8333-333333333333';
const TICKET = '44444444-4444-4444-8444-444444444444';

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('check-in conflict dismiss storage', () => {
  it('remembers dismissed ticket ids per user and event', () => {
    expect(loadDismissedConflicts(USER, ORG, EVENT).size).toBe(0);
    rememberDismissedConflict(USER, ORG, EVENT, TICKET);
    expect([...loadDismissedConflicts(USER, ORG, EVENT)]).toEqual([TICKET]);
    expect(loadDismissedConflicts('other-user', ORG, EVENT).size).toBe(0);
  });
});

describe('acknowledgeCheckInConflict', () => {
  it('persists via API on 204 and remembers locally', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await acknowledgeCheckInConflict({
      organisationId: ORG,
      eventId: EVENT,
      ticketId: TICKET,
      userId: USER,
      fetchImpl,
    });
    expect(result).toEqual({ ok: true, persisted: 'api' });
    expect(fetchImpl).toHaveBeenCalledWith(
      `/api/organisations/${ORG}/events/${EVENT}/check-ins/conflicts/${TICKET}/acknowledge`,
      { method: 'POST', cache: 'no-store' },
    );
    expect(loadDismissedConflicts(USER, ORG, EVENT).has(TICKET)).toBe(true);
  });

  it('falls back to local dismiss when the route is missing (404)', async () => {
    const fetchImpl = vi.fn(async () => new Response('Not Found', { status: 404 }));
    const result = await acknowledgeCheckInConflict({
      organisationId: ORG,
      eventId: EVENT,
      ticketId: TICKET,
      userId: USER,
      fetchImpl,
    });
    expect(result).toEqual({ ok: true, persisted: 'local' });
    expect(loadDismissedConflicts(USER, ORG, EVENT).has(TICKET)).toBe(true);
  });

  it('returns ok false on other HTTP errors without remembering', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 500 }));
    const result = await acknowledgeCheckInConflict({
      organisationId: ORG,
      eventId: EVENT,
      ticketId: TICKET,
      userId: USER,
      fetchImpl,
    });
    expect(result).toEqual({ ok: false });
    expect(loadDismissedConflicts(USER, ORG, EVENT).size).toBe(0);
  });

  it('returns ok false when fetch throws', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      acknowledgeCheckInConflict({
        organisationId: ORG,
        eventId: EVENT,
        ticketId: TICKET,
        userId: USER,
        fetchImpl,
      }),
    ).resolves.toEqual({ ok: false });
  });
});
