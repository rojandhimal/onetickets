import { createHash, randomBytes } from 'node:crypto';

/** A 256-bit URL-safe ticket key (43 characters). Only its SHA-256 hash is stored. */
export function newTicketKey(): string {
  return randomBytes(32).toString('base64url');
}

export const TICKET_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashTicketKey(key: string): Buffer {
  return createHash('sha256').update(key).digest();
}

/**
 * Fingerprint of the holds a checkout presented, so a retry with the same idempotency key must
 * also hold the same hold tokens. Order-independent.
 */
export function holdsDigest(holds: ReadonlyArray<{ id: string; token: string }>): Buffer {
  const hash = createHash('sha256');
  for (const hold of [...holds].sort((a, b) => a.id.localeCompare(b.id))) {
    hash.update(hold.id.toLowerCase()).update('\0');
    hash.update(createHash('sha256').update(hold.token).digest());
  }
  return hash.digest();
}

/**
 * The same for a paid order. It covers the buyer's details too, so correcting an email after a
 * decline can't silently reuse the order with the old one, and it never equals a free order's.
 */
export function paidRequestDigest(body: {
  holds: ReadonlyArray<{ id: string; token: string }>;
  name: string;
  email: string;
  marketingOptIn: boolean;
}): Buffer {
  return createHash('sha256')
    .update('paid\0')
    .update(holdsDigest(body.holds))
    .update(JSON.stringify([body.name, body.email, body.marketingOptIn]))
    .digest();
}
