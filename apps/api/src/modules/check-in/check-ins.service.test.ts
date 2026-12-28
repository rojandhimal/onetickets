import { describe, expect, it, vi } from 'vitest';
import {
  CHECK_IN_GUESTS_Q_MAX,
  encodeTicketPayload,
  encodeTicketToken,
  type CheckInScanBody,
} from '@onetickets/shared';
import { checkInEnabled, CheckInsService } from './check-ins.service.js';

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

describe('checkInEnabled', () => {
  it('is off unless FEATURE_CHECK_IN=true', () => {
    expect(checkInEnabled({ FEATURE_CHECK_IN: undefined })).toBe(false);
    expect(checkInEnabled({ FEATURE_CHECK_IN: 'on' })).toBe(false);
    expect(checkInEnabled({ FEATURE_CHECK_IN: 'true' })).toBe(true);
  });
});

describe('CheckInsService.searchGuests', () => {
  it('returns an empty list for a short query without hitting the database', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', 'true');
    const service = new CheckInsService({} as never, {} as never, null);
    await expect(service.searchGuests(ORG_ID, EVENT_ID, USER_ID, 'a')).resolves.toEqual({
      items: [],
    });
  });

  it('returns an empty list when q exceeds the max length without hitting the database', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', 'true');
    const service = new CheckInsService({} as never, {} as never, null);
    const tooLong = 'a'.repeat(CHECK_IN_GUESTS_Q_MAX + 1);
    await expect(service.searchGuests(ORG_ID, EVENT_ID, USER_ID, tooLong)).resolves.toEqual({
      items: [],
    });
  });

  it('returns 404 when FEATURE_CHECK_IN is unset', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', undefined);
    const service = new CheckInsService({} as never, {} as never, null);
    await expect(service.searchGuests(ORG_ID, EVENT_ID, USER_ID, 'ab')).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('CheckInsService.offlinePack', () => {
  it('returns 404 when FEATURE_CHECK_IN is unset', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', undefined);
    const service = new CheckInsService({} as never, {} as never, null);
    await expect(service.offlinePack(ORG_ID, EVENT_ID, USER_ID)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('audit-logs a pack download with eventId only (no PII)', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', 'true');
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const packTickets = vi.fn().mockResolvedValue([]);
    const packCheckIns = vi.fn().mockResolvedValue([]);
    const endsAt = new Date(Date.now() + 60 * 60 * 1000);
    const eventEnd = vi.fn().mockResolvedValue(endsAt);
    const uow = {
      run: (_ctx: unknown, fn: (tx: { query: typeof query }) => Promise<unknown>) => fn({ query }),
    };
    const service = new CheckInsService(
      uow as never,
      {
        packTickets,
        packCheckIns,
        eventEnd,
        eventTimeZone: vi.fn().mockResolvedValue('Australia/Perth'),
      } as never,
      null,
    );
    const pack = await service.offlinePack(ORG_ID, EVENT_ID, USER_ID);
    expect(pack).toMatchObject({
      organisationId: ORG_ID,
      userId: USER_ID,
      timeZone: 'Australia/Perth',
      eventId: EVENT_ID,
      tickets: [],
      endsAt: endsAt.toISOString(),
    });
    expect(eventEnd).toHaveBeenCalledWith(expect.anything(), ORG_ID, EVENT_ID);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('identity.audit_events'), [
      ORG_ID,
      USER_ID,
      'check_in.pack_downloaded',
      null,
      { eventId: EVENT_ID },
    ]);
  });
});

describe('CheckInsService.offlinePack after the event (SEC-27)', () => {
  it.each([new Date(Date.now() - 1000), null])(
    'returns no attendee data when the event end is %s',
    async (endsAt) => {
      vi.stubEnv('FEATURE_CHECK_IN', 'true');
      const query = vi.fn().mockResolvedValue({ rows: [] });
      const packTickets = vi.fn();
      const packCheckIns = vi.fn();
      const eventEnd = vi.fn().mockResolvedValue(endsAt);
      const uow = {
        run: (_ctx: unknown, fn: (tx: { query: typeof query }) => Promise<unknown>) =>
          fn({ query }),
      };
      const service = new CheckInsService(
        uow as never,
        {
          packTickets,
          packCheckIns,
          eventEnd,
          eventTimeZone: vi.fn().mockResolvedValue('Australia/Perth'),
        } as never,
        null,
      );
      const pack = await service.offlinePack(ORG_ID, EVENT_ID, USER_ID);
      expect(pack).toMatchObject({ tickets: [], checkIns: [], keys: [] });
      expect(packTickets).not.toHaveBeenCalled();
      expect(packCheckIns).not.toHaveBeenCalled();
    },
  );
});

describe('CheckInsService.checkInByName', () => {
  it('returns feature_off when FEATURE_CHECK_IN is unset', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', undefined);
    const service = new CheckInsService({} as never, {} as never, null);
    await expect(
      service.checkInByName(ORG_ID, EVENT_ID, USER_ID, {
        ticketId: TICKET_ID,
        ownerUserId: USER_ID,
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
    const eventEnd = vi.fn().mockResolvedValue(new Date('2027-01-10T10:00:00Z'));
    const service = new CheckInsService(
      uow as never,
      {
        counts,
        doorStats,
        eventEnd,
        eventTimeZone: vi.fn().mockResolvedValue('Australia/Perth'),
      } as never,
      null,
    );
    await expect(service.count(ORG_ID, EVENT_ID, USER_ID)).resolves.toEqual({
      userId: USER_ID,
      timeZone: 'Australia/Perth',
      endsAt: '2027-01-10T10:00:00.000Z',
      serverTime: expect.any(String),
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
    const body: CheckInScanBody = { token: token(), doorName: 'Main door', ownerUserId: USER_ID };
    await expect(service.scan(ORG_ID, EVENT_ID, USER_ID, body)).resolves.toEqual({
      result: 'invalid',
      reason: 'feature_off',
    });
  });

  it('returns not_a_ticket for a malformed token', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', 'true');
    const service = new CheckInsService({} as never, {} as never, null);
    await expect(
      service.scan(ORG_ID, EVENT_ID, USER_ID, {
        token: 'not-a-token',
        doorName: 'Main door',
        ownerUserId: USER_ID,
      }),
    ).resolves.toEqual({ result: 'invalid', reason: 'not_a_ticket' });
  });

  it('returns wrong_event when the token event does not match the path', async () => {
    vi.stubEnv('FEATURE_CHECK_IN', 'true');
    const service = new CheckInsService({} as never, {} as never, null);
    const otherEvent = '55555555-5555-4555-8555-555555555555';
    await expect(
      service.scan(ORG_ID, EVENT_ID, USER_ID, {
        token: token({ eventId: otherEvent }),
        ownerUserId: USER_ID,
        doorName: 'Main door',
      }),
    ).resolves.toEqual({ result: 'invalid', reason: 'wrong_event' });
  });
});
