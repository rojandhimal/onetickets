import { describe, expect, it, vi } from 'vitest';
import { checkInByNameBody, checkInScanBody } from '@onetickets/shared';
import type { AppRequest } from '../identity/index.js';
import { CheckInsController } from './check-ins.controller.js';
import type { CheckInsService } from './check-ins.service.js';

const ORG = '33333333-3333-4333-8333-333333333333';
const EVENT = '11111111-1111-4111-8111-111111111111';
const TICKET = '22222222-2222-4222-8222-222222222222';
const A = '44444444-4444-4444-8444-444444444444';
const B = '55555555-5555-4555-8555-555555555555';

function setup(userId: string) {
  const scan = vi.fn().mockResolvedValue({ result: 'invalid', reason: 'not_a_ticket' });
  const checkInByName = vi.fn().mockResolvedValue({ result: 'invalid', reason: 'not_a_ticket' });
  const controller = new CheckInsController({ scan, checkInByName } as unknown as CheckInsService);
  const request = { organisation: { id: ORG }, auth: { userId } } as unknown as AppRequest;
  return { controller, request, scan, checkInByName };
}

describe('check-ins bound to the original door user (SEC-28)', () => {
  const qr = { token: 'ticket-token', doorName: 'Main door', ownerUserId: A };
  const named = { ticketId: TICKET, doorName: 'Main door', ownerUserId: A };

  it('refuses QR and name check-ins when another user is signed in', async () => {
    const { controller, request, scan, checkInByName } = setup(B);
    await expect(controller.scan(request, EVENT, checkInScanBody.parse(qr))).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      controller.byName(request, EVENT, checkInByNameBody.parse(named)),
    ).rejects.toMatchObject({ status: 409 });
    expect(scan).not.toHaveBeenCalled();
    expect(checkInByName).not.toHaveBeenCalled();
  });

  it('records check-ins for the original user', async () => {
    const { controller, request, scan, checkInByName } = setup(A);
    await controller.scan(request, EVENT, checkInScanBody.parse(qr));
    await controller.byName(request, EVENT, checkInByNameBody.parse(named));
    expect(scan).toHaveBeenCalledWith(ORG, EVENT, A, qr);
    expect(checkInByName).toHaveBeenCalledWith(ORG, EVENT, A, named);
  });

  it('rejects QR and name check-ins without an owner id', () => {
    const qrWithoutOwner = { ...qr, ownerUserId: undefined };
    const namedWithoutOwner = { ...named, ownerUserId: undefined };
    expect(checkInScanBody.safeParse(qrWithoutOwner).success).toBe(false);
    expect(checkInByNameBody.safeParse(namedWithoutOwner).success).toBe(false);
  });

  it('rejects an invalid owner id', () => {
    expect(checkInScanBody.safeParse({ ...qr, ownerUserId: '' }).success).toBe(false);
    expect(checkInByNameBody.safeParse({ ...named, ownerUserId: 42 }).success).toBe(false);
  });
});
