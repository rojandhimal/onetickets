import {
  decodeTicketToken,
  ticketSigningInput,
  type CheckInScanDto,
  type OfflinePackDto,
} from '@onetickets/shared';

function base64UrlToBytes(value: string): Uint8Array | null {
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '==='.slice((padded.length + 3) % 4));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function asBufferSource(bytes: Uint8Array): BufferSource {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function verifyEd25519(
  publicKey: Uint8Array,
  signature: Uint8Array,
  payload: Uint8Array,
): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      asBufferSource(publicKey),
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
    return crypto.subtle.verify(
      { name: 'Ed25519' },
      key,
      asBufferSource(signature),
      asBufferSource(ticketSigningInput(payload)),
    );
  } catch {
    return false;
  }
}

/**
 * Offline admit / already_in / invalid against a downloaded pack (S3-3).
 * Does not mutate the pack; the caller records the local check-in and queues sync.
 */
export async function verifyOfflineScan(
  pack: OfflinePackDto,
  token: string,
  doorName: string,
): Promise<CheckInScanDto> {
  const decoded = decodeTicketToken(token);
  if (!decoded) return { result: 'invalid', reason: 'not_a_ticket' };
  if (decoded.eventId !== pack.eventId) return { result: 'invalid', reason: 'wrong_event' };

  const ticket = pack.tickets.find((row) => row.ticketId === decoded.ticketId);
  if (!ticket) return { result: 'invalid', reason: 'not_a_ticket' };
  if (ticket.revoked) return { result: 'invalid', reason: 'revoked' };
  if (!ticket.keyId || !ticket.signature) return { result: 'invalid', reason: 'unsigned' };
  if (ticket.keyId !== decoded.keyId) return { result: 'invalid', reason: 'bad_signature' };

  const key = pack.keys.find((row) => row.keyId === ticket.keyId);
  const publicKey = key ? base64UrlToBytes(key.publicKey) : null;
  const storedSig = base64UrlToBytes(ticket.signature);
  if (!publicKey || !storedSig) return { result: 'invalid', reason: 'bad_signature' };

  const ok = await verifyEd25519(publicKey, decoded.signature, decoded.payload);
  if (!ok) return { result: 'invalid', reason: 'bad_signature' };

  const previous = pack.checkIns.find((row) => row.ticketId === ticket.ticketId);
  if (previous) {
    return {
      result: 'already_in',
      ticketId: ticket.ticketId,
      holderName: ticket.holderName,
      ticketTypeName: ticket.ticketTypeName,
      previousDoorName: previous.doorName,
      previousScannedAt: previous.scannedAt,
    };
  }

  return {
    result: 'admit',
    ticketId: ticket.ticketId,
    holderName: ticket.holderName,
    ticketTypeName: ticket.ticketTypeName,
    doorName,
    scannedAt: new Date().toISOString(),
  };
}
