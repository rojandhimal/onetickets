import { z } from 'zod';

/**
 * The user the device recorded the check-in for (SEC-28). The API refuses the check-in when the
 * session belongs to someone else.
 */
const ownerUserId = z.string().min(1).max(128).optional();

/** Online door scan (S3-2). Offline sync (S3-3) reuses the same body with clientCheckInId. */
export const checkInScanBody = z.object({
  ownerUserId,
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

/** Check in from the name-search fallback (S3-4). Same result shape as a QR scan. */
export const checkInByNameBody = z.object({
  ownerUserId,
  ticketId: z.string().uuid(),
  doorName: z.string().trim().min(1).max(64),
  clientCheckInId: z.string().uuid().optional(),
});
export type CheckInByNameBody = z.infer<typeof checkInByNameBody>;

/** Max length for GET …/check-ins/guests?q= (SEC-26). Same budget as venue search. */
export const CHECK_IN_GUESTS_Q_MAX = 100;

/** GET …/check-ins/guests query. Short queries still return an empty list in the service. */
export const checkInGuestsQuery = z.object({
  q: z.string().trim().max(CHECK_IN_GUESTS_Q_MAX).optional().default(''),
});
export type CheckInGuestsQuery = z.infer<typeof checkInGuestsQuery>;

/** One guest row from name search (S3-4). Email is masked for the door screen. */
export interface CheckInGuestDto {
  ticketId: string;
  holderName: string;
  ticketTypeName: string;
  /** e.g. j•••@example.com */
  maskedEmail: string;
  checkedInAt: string | null;
  checkedInDoorName: string | null;
}

export interface CheckInGuestListDto {
  items: CheckInGuestDto[];
}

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

/** Per-door row on the organiser Check-in tab (S3-5). */
export interface CheckInDoorStatDto {
  doorName: string;
  admitted: number;
  lastAt: string | null;
  /** Distinct staff emails who scanned at this door (organiser view). */
  staffEmails: string[];
  /**
   * Heuristic until offline presence (S3-3): `active` if a scan landed in the last two minutes,
   * otherwise `idle`. Offline-with-pending-sync appears after S3-3.
   */
  presence: 'active' | 'idle';
  /** Queued offline scans for this door; always 0 until S3-3. */
  pendingSync: number;
}

/**
 * Double-admit after offline sync (S3-3). Empty while only online check-in is live:
 * the DB still enforces one row per ticket.
 */
export interface CheckInConflictDto {
  ticketId: string;
  /** Short stub code when known; otherwise the ticket id prefix. */
  ticketRef: string;
  holderName: string;
  doors: { doorName: string; scannedAt: string }[];
}

/**
 * Organiser acknowledgement of a double-admit conflict (S3-6 / handoff 9c).
 * Does not undo either check-in — clears the conflict from organiser review only.
 *
 * `POST …/check-ins/conflicts/:ticketId/acknowledge` → 204.
 * Backend: persist when a conflicts table exists; until then the web app dismisses locally.
 */
export const acknowledgeCheckInConflictParams = z.object({
  ticketId: z.string().uuid(),
});
export type AcknowledgeCheckInConflictParams = z.infer<typeof acknowledgeCheckInConflictParams>;

/** Live door header / organiser tally (S3-5). */
export interface CheckInCountDto {
  /** Signed-in user, so a shared phone can clear another user's door data (SEC-28). */
  userId?: string;
  /** Event time zone for showing the end time. */
  timeZone?: string;
  /** Current event end, so an online scanner follows changes to the event time (SEC-27). */
  endsAt?: string | null;
  /** Server time, used to correct the device clock for event-end cleanup. */
  serverTime?: string;
  checkedIn: number;
  issued: number;
  /** ISO timestamp of the most recent check-in, or null if none yet. */
  lastAt: string | null;
  /** Doors that have admitted at least one guest, highest count first. */
  doors: CheckInDoorStatDto[];
  /** Offline double-admits awaiting organiser review. */
  conflicts: CheckInConflictDto[];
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

/** Public key the door app verifies offline tickets with (S3-3 / ADR 0011). */
export interface OfflinePackKeyDto {
  keyId: string;
  /** Raw 32-byte Ed25519 public key, base64url. */
  publicKey: string;
}

export interface OfflinePackTicketDto {
  ticketId: string;
  ref: string;
  holderName: string;
  maskedEmail: string;
  ticketTypeName: string;
  keyId: string | null;
  /** Ed25519 signature over the ticket payload, base64url; null if unsigned. */
  signature: string | null;
  revoked: boolean;
}

export interface OfflinePackCheckInDto {
  ticketId: string;
  doorName: string;
  scannedAt: string;
}

/** Download before doors (S3-3). Kept on-device until the event ends or sign-out (SEC-27). */
export interface OfflinePackDto {
  organisationId: string;
  eventId: string;
  /** User who downloaded the pack. The device keeps the pack and its queued scans for them only. */
  userId?: string;
  /** Event time zone for showing the end time while offline. */
  timeZone?: string;
  downloadedAt: string;
  /** Event end. Packs saved before SEC-27 have no end time and are deleted from the device. */
  endsAt?: string | null;
  keys: OfflinePackKeyDto[];
  tickets: OfflinePackTicketDto[];
  checkIns: OfflinePackCheckInDto[];
}
