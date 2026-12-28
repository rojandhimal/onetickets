import { timingSafeEqual } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  CHECK_IN_GUESTS_Q_MAX,
  decodeTicketToken,
  type CheckInByNameBody,
  type CheckInCountDto,
  type CheckInGuestListDto,
  type CheckInScanBody,
  type CheckInScanDto,
  type DoorEventDto,
  type DoorEventListDto,
  type OfflinePackDto,
  type VenueInput,
} from '@onetickets/shared';
import { UnitOfWork } from '../../database/database.module.js';
import { ApiError, recordAudit } from '../identity/index.js';
import { TICKET_SIGNER, type TicketSigner } from '../ticketing/index.js';
import { CheckInsRepository } from './check-ins.repository.js';

const UNIQUE_VIOLATION = '23505';

/** Runtime flag for door check-in mutations and pack/guests reads (SEC-26). */
export function checkInEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FEATURE_CHECK_IN === 'true';
}

@Injectable()
export class CheckInsService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly checkIns: CheckInsRepository,
    @Inject(TICKET_SIGNER) private readonly signer: TicketSigner | null,
  ) {}

  /** Published upcoming events for the door pick screen (S3-1). */
  async listDoorEvents(organisationId: string, userId: string): Promise<DoorEventListDto> {
    return this.uow.run({ organisationId, userId }, async (tx) => {
      const rows = await this.checkIns.listDoorEvents(tx, organisationId);
      return {
        items: rows.map((row): DoorEventDto => ({
          id: row.id,
          name: row.name,
          startsAt: row.starts_at.toISOString(),
          endsAt: row.ends_at ? row.ends_at.toISOString() : null,
          timeZone: row.time_zone,
          venueLabel: venueLabel(row.venue),
        })),
      };
    });
  }

  /** Live tally for the scanner header / organiser check-in tab (S3-5). */
  async count(organisationId: string, eventId: string, userId: string): Promise<CheckInCountDto> {
    return this.uow.run({ organisationId, userId }, async (tx) => {
      const counts = await this.checkIns.counts(tx, organisationId, eventId);
      const doorRows = await this.checkIns.doorStats(tx, organisationId, eventId);
      const endsAt = await this.checkIns.eventEnd(tx, organisationId, eventId);
      const timeZone = await this.checkIns.eventTimeZone(tx, organisationId, eventId);
      const now = Date.now();
      return {
        userId,
        ...(timeZone ? { timeZone } : {}),
        endsAt: endsAt ? endsAt.toISOString() : null,
        serverTime: new Date(now).toISOString(),
        checkedIn: counts.checkedIn,
        issued: counts.issued,
        lastAt: counts.lastAt ? counts.lastAt.toISOString() : null,
        doors: doorRows.map((row) => {
          const lastMs = row.last_at ? row.last_at.getTime() : 0;
          return {
            doorName: row.door_name,
            admitted: Number(row.admitted),
            lastAt: row.last_at ? row.last_at.toISOString() : null,
            staffEmails: row.staff_emails ?? [],
            presence: now - lastMs < 120_000 ? ('active' as const) : ('idle' as const),
            pendingSync: 0,
          };
        }),
        // Double-admits appear after offline sync (S3-3); online path keeps one row per ticket.
        conflicts: [],
      };
    });
  }

  /**
   * Offline download pack for the door phone (S3-3 / ADR 0011).
   * Behind FEATURE_CHECK_IN: off → 404 (same unfinished-surface pattern as invites / attendee).
   * Audit-logs each download with org, event and actor user ids only (no emails / PII).
   */
  async offlinePack(
    organisationId: string,
    eventId: string,
    userId: string,
  ): Promise<OfflinePackDto> {
    this.assertCheckInEnabled();
    return this.uow.run({ organisationId, userId }, async (tx) => {
      const endsAt = await this.checkIns.eventEnd(tx, organisationId, eventId);
      const timeZone = await this.checkIns.eventTimeZone(tx, organisationId, eventId);
      const ended = !endsAt || endsAt.getTime() <= Date.now();
      const keys: OfflinePackDto['keys'] = [];
      if (this.signer && !ended) {
        const publicKey = await this.signer.publicKey();
        keys.push({
          keyId: this.signer.keyId,
          publicKey: Buffer.from(publicKey).toString('base64url'),
        });
      }
      // Ended events (or unknown ones) return no attendee data.
      const tickets = ended ? [] : await this.checkIns.packTickets(tx, organisationId, eventId);
      const checkIns = ended ? [] : await this.checkIns.packCheckIns(tx, organisationId, eventId);
      await recordAudit(tx, organisationId, userId, 'check_in.pack_downloaded', null, {
        eventId,
      });
      return {
        organisationId,
        eventId,
        userId,
        ...(timeZone ? { timeZone } : {}),
        downloadedAt: new Date().toISOString(),
        endsAt: endsAt ? endsAt.toISOString() : null,
        keys,
        tickets: tickets.map((row) => ({
          ticketId: row.ticket_id,
          ref: row.ref,
          holderName: row.holder_name,
          maskedEmail: maskEmail(row.buyer_email),
          ticketTypeName: row.ticket_type_name,
          keyId: row.key_id,
          signature: row.signature ? Buffer.from(row.signature).toString('base64url') : null,
          revoked: Boolean(row.revoked_at),
        })),
        checkIns: checkIns.map((row) => ({
          ticketId: row.ticket_id,
          doorName: row.door_name,
          scannedAt: row.scanned_at.toISOString(),
        })),
      };
    });
  }

  /**
   * Name / stub-ref search for the door fallback (S3-4). Emails are masked.
   * Behind FEATURE_CHECK_IN: off → 404. `q` longer than CHECK_IN_GUESTS_Q_MAX yields an empty list
   * (Zod also caps the query string). Wildcard characters in `q` stay escaped in the repository.
   */
  async searchGuests(
    organisationId: string,
    eventId: string,
    userId: string,
    query: string,
  ): Promise<CheckInGuestListDto> {
    this.assertCheckInEnabled();
    const trimmed = query.trim();
    if (trimmed.length < 2 || trimmed.length > CHECK_IN_GUESTS_Q_MAX) return { items: [] };
    return this.uow.run({ organisationId, userId }, async (tx) => {
      const rows = await this.checkIns.searchGuests(tx, organisationId, eventId, trimmed);
      return {
        items: rows.map((row) => ({
          ticketId: row.ticket_id,
          holderName: row.holder_name,
          ticketTypeName: row.ticket_type_name,
          maskedEmail: maskEmail(row.buyer_email),
          checkedInAt: row.checked_in_at ? row.checked_in_at.toISOString() : null,
          checkedInDoorName: row.checked_in_door,
        })),
      };
    });
  }

  /**
   * Check-in from name search (S3-4). Skips QR crypto; still enforces event, revoke and INV-6.
   */
  async checkInByName(
    organisationId: string,
    eventId: string,
    userId: string,
    body: CheckInByNameBody,
  ): Promise<CheckInScanDto> {
    if (!checkInEnabled()) {
      return { result: 'invalid', reason: 'feature_off' };
    }
    return this.uow.run({ organisationId, userId }, async (tx) => {
      const ticket = await this.checkIns.ticketForCheckIn(
        tx,
        organisationId,
        eventId,
        body.ticketId,
      );
      if (!ticket) return { result: 'invalid', reason: 'not_a_ticket' };
      if (ticket.revoked_at) return { result: 'invalid', reason: 'revoked' };

      const existing = await this.checkIns.findByTicket(tx, ticket.id);
      if (existing) {
        return {
          result: 'already_in',
          ticketId: ticket.id,
          holderName: existing.holder_name,
          ticketTypeName: existing.ticket_type_name,
          previousDoorName: existing.door_name,
          previousScannedAt: existing.scanned_at.toISOString(),
        };
      }

      try {
        const created = await this.checkIns.insert(tx, {
          organisationId,
          eventId,
          ticketId: ticket.id,
          doorName: body.doorName,
          scannedBy: userId,
          source: 'name_search',
          clientCheckInId: body.clientCheckInId,
        });
        return {
          result: 'admit',
          ticketId: ticket.id,
          holderName: created.holder_name,
          ticketTypeName: created.ticket_type_name,
          doorName: created.door_name,
          scannedAt: created.scanned_at.toISOString(),
        };
      } catch (error) {
        if (isUniqueViolation(error)) {
          const previous = await this.checkIns.findByTicket(tx, ticket.id);
          if (previous) {
            return {
              result: 'already_in',
              ticketId: ticket.id,
              holderName: previous.holder_name,
              ticketTypeName: previous.ticket_type_name,
              previousDoorName: previous.door_name,
              previousScannedAt: previous.scanned_at.toISOString(),
            };
          }
        }
        throw error;
      }
    });
  }

  /**
   * Verifies a QR token against the stored ticket and records a check-in.
   * Returns admit / already_in / invalid — never throws for a bad ticket.
   */
  async scan(
    organisationId: string,
    eventId: string,
    userId: string,
    body: CheckInScanBody,
  ): Promise<CheckInScanDto> {
    if (!checkInEnabled()) {
      return { result: 'invalid', reason: 'feature_off' };
    }

    const decoded = decodeTicketToken(body.token);
    if (!decoded) {
      return { result: 'invalid', reason: 'not_a_ticket' };
    }
    if (decoded.eventId !== eventId) {
      return { result: 'invalid', reason: 'wrong_event' };
    }

    return this.uow.run({ organisationId, userId }, async (tx) => {
      const ticket = await this.checkIns.ticketForCheckIn(
        tx,
        organisationId,
        eventId,
        decoded.ticketId,
      );
      if (!ticket) {
        return { result: 'invalid', reason: 'not_a_ticket' };
      }
      if (ticket.revoked_at) {
        return { result: 'invalid', reason: 'revoked' };
      }
      if (!ticket.signature || !ticket.key_id) {
        return { result: 'invalid', reason: 'unsigned' };
      }
      if (ticket.key_id !== decoded.keyId || !sameSignature(ticket.signature, decoded.signature)) {
        return { result: 'invalid', reason: 'bad_signature' };
      }

      const existing = await this.checkIns.findByTicket(tx, ticket.id);
      if (existing) {
        return {
          result: 'already_in',
          ticketId: ticket.id,
          holderName: existing.holder_name,
          ticketTypeName: existing.ticket_type_name,
          previousDoorName: existing.door_name,
          previousScannedAt: existing.scanned_at.toISOString(),
        };
      }

      try {
        const created = await this.checkIns.insert(tx, {
          organisationId,
          eventId,
          ticketId: ticket.id,
          doorName: body.doorName,
          scannedBy: userId,
          source: 'scan',
          clientCheckInId: body.clientCheckInId,
        });
        return {
          result: 'admit',
          ticketId: ticket.id,
          holderName: created.holder_name,
          ticketTypeName: created.ticket_type_name,
          doorName: created.door_name,
          scannedAt: created.scanned_at.toISOString(),
        };
      } catch (error) {
        // Concurrent first scans: one wins, the other is already_in (INV-6).
        if (isUniqueViolation(error)) {
          const previous = await this.checkIns.findByTicket(tx, ticket.id);
          if (previous) {
            return {
              result: 'already_in',
              ticketId: ticket.id,
              holderName: previous.holder_name,
              ticketTypeName: previous.ticket_type_name,
              previousDoorName: previous.door_name,
              previousScannedAt: previous.scanned_at.toISOString(),
            };
          }
        }
        throw error;
      }
    });
  }

  /**
   * Unfinished check-in surface: hide pack/guests when the flag is off (404), matching
   * FEATURE_MEMBER_INVITES / FEATURE_ATTENDEE_TICKETS. POSTs keep the soft `feature_off` body.
   */
  private assertCheckInEnabled(): void {
    if (!checkInEnabled()) {
      throw new ApiError(HttpStatus.NOT_FOUND, 'not_found', 'Not found.');
    }
  }
}

function sameSignature(stored: Buffer, presented: Uint8Array): boolean {
  if (stored.length !== presented.length) return false;
  return timingSafeEqual(stored, Buffer.from(presented));
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: string }).code === UNIQUE_VIOLATION
  );
}

function venueLabel(venue: VenueInput | null): string | null {
  if (!venue) return null;
  if (venue.kind === 'online') return 'Online';
  return `${venue.suburb} · ${venue.name}`;
}

/** Door screen masking: j•••@example.com (handoff S3-4). */
function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '•••';
  return `${email[0]}•••${email.slice(at)}`;
}
