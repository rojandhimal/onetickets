import { describe, expect, it, vi } from 'vitest';
import { encodeTicketPayload, encodeTicketToken, type CheckInScanBody } from '@onetickets/shared';
import { CheckInsService } from './check-ins.service.js';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const TICKET_ID = '22222222-2222-4222-8222-222222222222';
const ORG_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '44444444-4444-4444-8444-444444444444';

function token(overrides: { eventId?: string; ticketId?: string; keyId?: string } = {}): string {
  const payload = encodeTicketPayload({
    keyId: overrides.keyId ?? '0123456789abcdef',
    eventId: overrides.eventId ?? EVENT_ID,
    ticketId: overrides.ticketId ?? TICKET_ID,
    issuedAt: new Date('2026-12-13T10:00:00Z'),
  });
  const signature = new Uint8Array(64).fill(7);
  return encodeTicketToken(payload, signature);
}

describe('CheckInsService.searchGuests', () => {
  it('returns an empty list for a short query without hitting the database', async () => {
    const service = new CheckInsService({} as never, {} as never, null);
    await expect(service.searchGuests(ORG_ID, EVENT_ID, USER_ID, 'a')).resolves.toEqual({
      items: [],
    });
  });
});

describe('CheckInsService.checkInByName', () => {
  it('returns feature_off when FEATURE_CHECK_IN is unset', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', undefined);
    const service = new CheckInsService({} as never, {} as never, null);
    await expect(
      service.checkInByName(ORG_ID, EVENT_ID, USER_ID, {
        ticketId: TICKET_ID,
        doorName: 'Main door',
      }),
    ).resolves.toEqual({ result: 'invalid', reason: 'feature_off' });
  });
});

describe('CheckInsService.count', () => {
  it('includes door stats and empty conflicts', async () => {
    const lastAt = new Date(Date.now() - 10 * 60_000);
    const doorStats = vi.fn().mockResolvedValue([
      {
        door_name: 'Main door',
        admitted: '3',
        last_at: lastAt,
        staff_emails: ['door@example.test'],
      },
    ]);
    const counts = vi.fn().mockResolvedValue({ checkedIn: 3, issued: 40, lastAt });
    const uow = {
      run: (_ctx: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({}),
    };
    const service = new CheckInsService(uow as never, { counts, doorStats } as never, null);
    await expect(service.count(ORG_ID, EVENT_ID, USER_ID)).resolves.toEqual({
      checkedIn: 3,
      issued: 40,
      lastAt: lastAt.toISOString(),
      doors: [
        {
          doorName: 'Main door',
          admitted: 3,
          lastAt: lastAt.toISOString(),
          staffEmails: ['door@example.test'],
          presence: 'idle',
          pendingSync: 0,
        },
      ],
      conflicts: [],
    });
  });
});

describe('CheckInsService.scan', () => {
  it('returns feature_off when FEATURE_CHECK_IN is unset', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', undefined);
    const service = new CheckInsService({} as never, {} as never, null);
    const body: CheckInScanBody = { token: token(), doorName: 'Main door' };
    await expect(service.scan(ORG_ID, EVENT_ID, USER_ID, body)).resolves.toEqual({
      result: 'invalid',
      reason: 'feature_off',
    });
  });

  it('returns not_a_ticket for a malformed token', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', 'true');
    const service = new CheckInsService({} as never, {} as never, null);
    await expect(
      service.scan(ORG_ID, EVENT_ID, USER_ID, { token: 'not-a-token', doorName: 'Main door' }),
    ).resolves.toEqual({ result: 'invalid', reason: 'not_a_ticket' });
  });

  it('returns wrong_event when the token event does not match the path', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', 'true');
    const service = new CheckInsService({} as never, {} as never, null);
    const otherEvent = '55555555-5555-4555-8555-555555555555';
    await expect(
      service.scan(ORG_ID, EVENT_ID, USER_ID, {
        token: token({ eventId: otherEvent }),
        doorName: 'Main door',
      }),
    ).resolves.toEqual({ result: 'invalid', reason: 'wrong_event' });
  });
});
