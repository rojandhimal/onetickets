import { describe, expect, it } from 'vitest';
import { checkInGuestOffline, searchGuestsInPack } from './offline-pack';
import type { OfflinePackDto } from '@onetickets/shared';

const pack: OfflinePackDto = {
  organisationId: '33333333-3333-4333-8333-333333333333',
  eventId: '11111111-1111-4111-8111-111111111111',
  downloadedAt: '2026-12-14T00:00:00.000Z',
  keys: [],
  tickets: [
    {
      ticketId: '22222222-2222-4222-8222-222222222222',
      ref: 'ABCD1234',
      holderName: 'Alex Example',
      maskedEmail: 'a•••@example.com',
      ticketTypeName: 'General',
      keyId: null,
      signature: null,
      revoked: false,
    },
    {
      ticketId: '55555555-5555-4555-8555-555555555555',
      ref: 'ZZZZ9999',
      holderName: 'Blair Example',
      maskedEmail: 'b•••@example.com',
      ticketTypeName: 'VIP',
      keyId: null,
      signature: null,
      revoked: true,
    },
  ],
  checkIns: [
    {
      ticketId: '22222222-2222-4222-8222-222222222222',
      doorName: 'Side gate',
      scannedAt: '2026-12-14T01:00:00.000Z',
    },
  ],
};

describe('searchGuestsInPack', () => {
  it('matches holder name and stub, skips revoked, shows In state', () => {
    expect(searchGuestsInPack(pack, 'al')).toEqual([
      {
        ticketId: '22222222-2222-4222-8222-222222222222',
        holderName: 'Alex Example',
        ticketTypeName: 'General',
        maskedEmail: 'a•••@example.com',
        checkedInAt: '2026-12-14T01:00:00.000Z',
        checkedInDoorName: 'Side gate',
      },
    ]);
    expect(searchGuestsInPack(pack, 'blair')).toEqual([]);
    expect(searchGuestsInPack(pack, 'a')).toEqual([]);
  });
});

describe('checkInGuestOffline', () => {
  it('returns already_in when the pack already has a check-in', () => {
    expect(
      checkInGuestOffline(pack, '22222222-2222-4222-8222-222222222222', 'Main door'),
    ).toEqual({
      result: 'already_in',
      ticketId: '22222222-2222-4222-8222-222222222222',
      holderName: 'Alex Example',
      ticketTypeName: 'General',
      previousDoorName: 'Side gate',
      previousScannedAt: '2026-12-14T01:00:00.000Z',
    });
  });

  it('admits a guest who is not yet in', () => {
    const empty: OfflinePackDto = { ...pack, checkIns: [] };
    const body = checkInGuestOffline(
      empty,
      '22222222-2222-4222-8222-222222222222',
      'Main door',
    );
    expect(body.result).toBe('admit');
    if (body.result === 'admit') {
      expect(body.doorName).toBe('Main door');
      expect(body.holderName).toBe('Alex Example');
    }
  });
});
