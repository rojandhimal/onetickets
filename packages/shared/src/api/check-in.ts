import { z } from 'zod';

/** Online door scan (S3-2). Offline sync (S3-3) reuses the same body with clientCheckInId. */
export const checkInScanBody = z.object({
  /** Base64url QR token from the ticket stub. */
  token: z.string().min(1).max(256),
  /** Door label shown on already-in results, e.g. "Main door". */
  doorName: z.string().trim().min(1).max(64),
  /**
   * Optional client-generated id for offline/retry idempotency. Unique per event when set.
   */
  clientCheckInId: z.string().uuid().optional(),
});
export type CheckInScanBody = z.infer<typeof checkInScanBody>;

export const CHECK_IN_RESULTS = ['admit', 'already_in', 'invalid'] as const;
export type CheckInResultKind = (typeof CHECK_IN_RESULTS)[number];

export const CHECK_IN_INVALID_REASONS = [
  'not_a_ticket',
  'wrong_event',
  'unsigned',
  'bad_signature',
  'revoked',
  'feature_off',
] as const;
export type CheckInInvalidReason = (typeof CHECK_IN_INVALID_REASONS)[number];

/** Successful first scan. */
export interface CheckInAdmitDto {
  result: 'admit';
  ticketId: string;
  holderName: string;
  ticketTypeName: string;
  doorName: string;
  scannedAt: string;
}

/** Ticket was already checked in (INV-6). */
export interface CheckInAlreadyInDto {
  result: 'already_in';
  ticketId: string;
  holderName: string;
  ticketTypeName: string;
  /** Door and time of the earlier check-in. */
  previousDoorName: string;
  previousScannedAt: string;
}

/** Do not admit. */
export interface CheckInInvalidDto {
  result: 'invalid';
  reason: CheckInInvalidReason;
}

export type CheckInScanDto = CheckInAdmitDto | CheckInAlreadyInDto | CheckInInvalidDto;

/** Live door header / organiser tally (S3-5 first slice). */
export interface CheckInCountDto {
  checkedIn: number;
  issued: number;
  /** ISO timestamp of the most recent check-in, or null if none yet. */
  lastAt: string | null;
}

/**
 * Published event a scanTickets member can pick for door check-in (S3-1).
 * Drafts and money fields are never included.
 */
export interface DoorEventDto {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string | null;
  timeZone: string;
  /** "Suburb · Venue", "Online", or null when unset. */
  venueLabel: string | null;
}

export interface DoorEventListDto {
  items: DoorEventDto[];
}

/** Suggested door labels on the pick screen (S3-1). "Other…" is free text. */
export const DOOR_NAME_PRESETS = ['Main door', 'Side gate', 'Box office'] as const;
export type DoorNamePreset = (typeof DOOR_NAME_PRESETS)[number];
