import { Injectable } from '@nestjs/common';
import type { VenueInput } from '@onetickets/shared';
import type pg from 'pg';

/** node-pg sometimes returns a Postgres array literal instead of a JS array. */
function emailsFromPg(value: string[] | string | null | undefined): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  if (typeof value !== 'string' || value.length === 0 || value === '{}') return [];
  return value
    .replace(/^\{|\}$/g, '')
    .split(',')
    .map((part) => part.replace(/^"|"$/g, '').trim())
    .filter(Boolean);
}

export interface DoorEventRow {
  id: string;
  name: string;
  starts_at: Date;
  ends_at: Date | null;
  time_zone: string;
  venue: VenueInput | null;
}

export interface TicketForCheckIn {
  id: string;
  organisation_id: string;
  event_id: string;
  ticket_type_name: string;
  holder_name: string;
  key_id: string | null;
  signature: Buffer | null;
  revoked_at: Date | null;
}

export interface CheckInRow {
  id: string;
  ticket_id: string;
  door_name: string;
  scanned_at: Date;
  holder_name: string;
  ticket_type_name: string;
}

export interface NewCheckIn {
  organisationId: string;
  eventId: string;
  ticketId: string;
  doorName: string;
  scannedBy: string;
  source: 'scan' | 'name_search' | 'offline_sync';
  clientCheckInId?: string;
}

@Injectable()
export class CheckInsRepository {
  /**
   * Published events for this org that have not ended yet (today + upcoming), soonest first.
   * Door staff use this for the S3-1 pick screen — never drafts.
   */
  async listDoorEvents(tx: pg.PoolClient, organisationId: string): Promise<DoorEventRow[]> {
    const { rows } = await tx.query<DoorEventRow>(
      `select id, name, starts_at, ends_at, time_zone, venue
       from catalogue.events
       where organisation_id = $1
         and status = 'published'
         and name is not null
         and starts_at is not null
         and coalesce(ends_at, starts_at) >= now()
       order by starts_at asc
       limit 100`,
      [organisationId],
    );
    return rows;
  }

  /** Time zone of an event in this organisation. */
  async eventTimeZone(
    tx: pg.PoolClient,
    organisationId: string,
    eventId: string,
  ): Promise<string | null> {
    const { rows } = await tx.query<{ time_zone: string }>(
      `select time_zone from catalogue.events where organisation_id = $1 and id = $2`,
      [organisationId, eventId],
    );
    return rows[0]?.time_zone ?? null;
  }

  /**
   * Effective end of an event in this organisation; null when the event is missing.
   * An event without an end time ends at its start time.
   */
  async eventEnd(tx: pg.PoolClient, organisationId: string, eventId: string): Promise<Date | null> {
    const { rows } = await tx.query<{ ends_at: Date | null }>(
      `select coalesce(ends_at, starts_at) as ends_at
       from catalogue.events
       where organisation_id = $1 and id = $2`,
      [organisationId, eventId],
    );
    return rows[0]?.ends_at ?? null;
  }

  async ticketForCheckIn(
    tx: pg.PoolClient,
    organisationId: string,
    eventId: string,
    ticketId: string,
  ): Promise<TicketForCheckIn | null> {
    const { rows } = await tx.query<TicketForCheckIn>(
      `select t.id, t.organisation_id, t.event_id, tt.name as ticket_type_name,
              o.buyer_name as holder_name, t.key_id, t.signature, t.revoked_at
       from ticketing.tickets t
       join catalogue.ticket_types tt on tt.id = t.ticket_type_id
       join checkout.orders o on o.id = t.order_id
       where t.id = $1 and t.organisation_id = $2 and t.event_id = $3`,
      [ticketId, organisationId, eventId],
    );
    return rows[0] ?? null;
  }

  async findByTicket(tx: pg.PoolClient, ticketId: string): Promise<CheckInRow | null> {
    const { rows } = await tx.query<CheckInRow>(
      `select c.id, c.ticket_id, c.door_name, c.scanned_at,
              o.buyer_name as holder_name, tt.name as ticket_type_name
       from ticketing.check_ins c
       join ticketing.tickets t on t.id = c.ticket_id
       join catalogue.ticket_types tt on tt.id = t.ticket_type_id
       join checkout.orders o on o.id = t.order_id
       where c.ticket_id = $1`,
      [ticketId],
    );
    return rows[0] ?? null;
  }

  async counts(
    tx: pg.PoolClient,
    organisationId: string,
    eventId: string,
  ): Promise<{ checkedIn: number; issued: number; lastAt: Date | null }> {
    const { rows } = await tx.query<{ checked_in: string; issued: string; last_at: Date | null }>(
      `select
         (select count(*)::text from ticketing.check_ins c
           where c.organisation_id = $1 and c.event_id = $2) as checked_in,
         (select count(*)::text from ticketing.tickets t
           where t.organisation_id = $1 and t.event_id = $2 and t.revoked_at is null) as issued,
         (select max(c.scanned_at) from ticketing.check_ins c
           where c.organisation_id = $1 and c.event_id = $2) as last_at`,
      [organisationId, eventId],
    );
    const row = rows[0]!;
    return {
      checkedIn: Number(row.checked_in),
      issued: Number(row.issued),
      lastAt: row.last_at,
    };
  }

  /** Per-door admitted counts and the staff emails who scanned there (S3-5). */
  async doorStats(
    tx: pg.PoolClient,
    organisationId: string,
    eventId: string,
  ): Promise<
    {
      door_name: string;
      admitted: string;
      last_at: Date | null;
      staff_emails: string[];
    }[]
  > {
    const { rows } = await tx.query<{
      door_name: string;
      admitted: string;
      last_at: Date | null;
      staff_emails: string[] | string | null;
    }>(
      `select c.door_name,
              count(*)::text as admitted,
              max(c.scanned_at) as last_at,
              coalesce(json_agg(distinct u.email order by u.email), '[]'::json) as staff_emails
       from ticketing.check_ins c
       join identity.users u on u.id = c.scanned_by
       where c.organisation_id = $1 and c.event_id = $2
       group by c.door_name
       order by count(*) desc, c.door_name asc`,
      [organisationId, eventId],
    );
    return rows.map((row) => ({
      ...row,
      staff_emails: emailsFromPg(row.staff_emails),
    }));
  }

  async packTickets(
    tx: pg.PoolClient,
    organisationId: string,
    eventId: string,
  ): Promise<
    {
      ticket_id: string;
      ref: string;
      holder_name: string;
      buyer_email: string;
      ticket_type_name: string;
      key_id: string | null;
      signature: Buffer | null;
      revoked_at: Date | null;
    }[]
  > {
    const { rows } = await tx.query<{
      ticket_id: string;
      ref: string;
      holder_name: string;
      buyer_email: string;
      ticket_type_name: string;
      key_id: string | null;
      signature: Buffer | null;
      revoked_at: Date | null;
    }>(
      `select t.id as ticket_id, t.ref, o.buyer_name as holder_name, o.buyer_email::text as buyer_email,
              tt.name as ticket_type_name, t.key_id, t.signature, t.revoked_at
       from ticketing.tickets t
       join catalogue.ticket_types tt on tt.id = t.ticket_type_id
       join checkout.orders o on o.id = t.order_id
       where t.organisation_id = $1 and t.event_id = $2
       order by o.buyer_name asc, t.ref asc
       limit 20000`,
      [organisationId, eventId],
    );
    return rows;
  }

  async packCheckIns(
    tx: pg.PoolClient,
    organisationId: string,
    eventId: string,
  ): Promise<{ ticket_id: string; door_name: string; scanned_at: Date }[]> {
    const { rows } = await tx.query<{ ticket_id: string; door_name: string; scanned_at: Date }>(
      `select ticket_id, door_name, scanned_at
       from ticketing.check_ins
       where organisation_id = $1 and event_id = $2
       order by scanned_at asc
       limit 20000`,
      [organisationId, eventId],
    );
    return rows;
  }

  async searchGuests(
    tx: pg.PoolClient,
    organisationId: string,
    eventId: string,
    query: string,
  ): Promise<
    {
      ticket_id: string;
      holder_name: string;
      ticket_type_name: string;
      buyer_email: string;
      checked_in_at: Date | null;
      checked_in_door: string | null;
    }[]
  > {
    const pattern = `%${query.replace(/[%_\\]/g, '\\$&')}%`;
    const { rows } = await tx.query<{
      ticket_id: string;
      holder_name: string;
      ticket_type_name: string;
      buyer_email: string;
      checked_in_at: Date | null;
      checked_in_door: string | null;
    }>(
      `select t.id as ticket_id, o.buyer_name as holder_name, tt.name as ticket_type_name,
              o.buyer_email::text as buyer_email, c.scanned_at as checked_in_at,
              c.door_name as checked_in_door
       from ticketing.tickets t
       join catalogue.ticket_types tt on tt.id = t.ticket_type_id
       join checkout.orders o on o.id = t.order_id
       left join ticketing.check_ins c on c.ticket_id = t.id
       where t.organisation_id = $1
         and t.event_id = $2
         and t.revoked_at is null
         and (o.buyer_name ilike $3 escape '\\' or t.ref ilike $3 escape '\\')
       order by o.buyer_name asc, tt.name asc
       limit 25`,
      [organisationId, eventId, pattern],
    );
    return rows;
  }

  async insert(tx: pg.PoolClient, row: NewCheckIn): Promise<CheckInRow> {
    const { rows } = await tx.query<CheckInRow>(
      `with inserted as (
         insert into ticketing.check_ins
           (organisation_id, event_id, ticket_id, door_name, scanned_by, source, client_check_in_id)
         values ($1, $2, $3, $4, $5, $6, $7)
         returning id, ticket_id, door_name, scanned_at
       )
       select i.id, i.ticket_id, i.door_name, i.scanned_at,
              o.buyer_name as holder_name, tt.name as ticket_type_name
       from inserted i
       join ticketing.tickets t on t.id = i.ticket_id
       join catalogue.ticket_types tt on tt.id = t.ticket_type_id
       join checkout.orders o on o.id = t.order_id`,
      [
        row.organisationId,
        row.eventId,
        row.ticketId,
        row.doorName,
        row.scannedBy,
        row.source,
        row.clientCheckInId ?? null,
      ],
    );
    return rows[0]!;
  }
}
