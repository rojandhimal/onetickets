import { Injectable } from '@nestjs/common';
import type {
  AccessibilityFeature,
  CancellationPolicy,
  EventStatus,
  EventTemplate,
  PublicVenueDto,
  SalesEnd,
  SalesStart,
  TicketTypeInput,
  VenueInput,
  WizardStep,
} from '@onetickets/shared';
import type pg from 'pg';
import type { PriceCandidate } from './pricing.js';

export interface EventRow {
  id: string;
  organisation_id: string;
  status: EventStatus;
  version: number;
  template: EventTemplate;
  name: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
  time_zone: string;
  venue: VenueInput | null;
  about: string;
  accessibility_features: AccessibilityFeature[];
  accessibility_notes: string;
  cancellation_policy: CancellationPolicy;
  contact_email: string | null;
  banner_key: string | null;
  banner_width: number | null;
  banner_height: number | null;
  banner_focus_x: number;
  banner_focus_y: number;
  last_step: WizardStep;
  slug: string | null;
  published_at: Date | null;
  updated_at: Date;
}

/**
 * Columns read for the public event page. Private columns (organisation_id, contact_email and an
 * online event's url) stay inside Postgres and are never projected into the api process.
 */
export interface PublicEventRow {
  id: string;
  slug: string;
  name: string;
  starts_at: Date;
  ends_at: Date;
  published_at: Date;
  time_zone: string;
  template: EventTemplate;
  organiser_name: string | null;
  venue: PublicVenueDto;
  about: string;
  accessibility_features: AccessibilityFeature[];
  accessibility_notes: string;
  cancellation_policy: CancellationPolicy;
  has_contact_email: boolean;
  banner_key: string | null;
  banner_width: number | null;
  banner_height: number | null;
  banner_focus_x: number;
  banner_focus_y: number;
}

export interface TicketTypeRow {
  id: string;
  event_id: string;
  name: string;
  capacity: number;
  max_per_order: number;
  price_cents: number;
  absorb_fees: boolean;
  currency: 'AUD';
  sales_start: SalesStart;
  sales_end: SalesEnd;
  /** From inventory.ticket_inventory, which every ticket type has (INV-1). */
  sold: number;
  held: number;
}

/** Columns an autosave may set, already validated and sanitised by the service. */
export interface EventChanges {
  name?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  time_zone?: string;
  venue?: VenueInput | null;
  city?: string | null;
  about?: string;
  accessibility_features?: AccessibilityFeature[];
  accessibility_notes?: string;
  cancellation_policy?: CancellationPolicy;
  contact_email?: string | null;
  banner_focus_x?: number;
  banner_focus_y?: number;
  last_step?: WizardStep;
}

/** Columns read for browse cards. Private and detail-only columns are omitted in SQL. */
export interface BrowseRow {
  id: string;
  slug: string;
  name: string;
  starts_at: Date;
  time_zone: string;
  template: EventTemplate;
  suburb: string | null;
  venue_name: string | null;
  online: boolean;
  banner_key: string | null;
  banner_width: number | null;
  banner_height: number | null;
  banner_focus_x: number;
  banner_focus_y: number;
  /** catalogue.from_price_candidates(): the "from" rule, before fees. */
  price_candidates: PriceCandidate[];
}

const EVENT_COLUMNS = `id, organisation_id, status, version, template, name, starts_at, ends_at,
  time_zone, venue, about, accessibility_features, accessibility_notes, cancellation_policy,
  contact_email, banner_key, banner_width, banner_height, banner_focus_x, banner_focus_y,
  last_step, slug, published_at, updated_at`;

const PUBLIC_EVENT_COLUMNS = `id, slug, name, starts_at, ends_at, published_at, time_zone,
  template, catalogue.organiser_name(organisation_id) as organiser_name,
  case when venue ->> 'kind' = 'online' then '{"kind":"online"}'::jsonb else venue end as venue,
  about, accessibility_features, accessibility_notes, cancellation_policy,
  (contact_email is not null) as has_contact_email,
  banner_key, banner_width, banner_height, banner_focus_x, banner_focus_y`;

const TICKET_TYPE_COLUMNS = `t.id, t.event_id, t.name, t.capacity, t.max_per_order, t.price_cents,
  t.absorb_fees, t.currency, t.sales_start, t.sales_end, i.sold, i.held`;

export interface TicketTypeSummaryRow {
  id: string;
  event_id: string;
  organisation_id: string;
  name: string;
  capacity: number;
  max_per_order: number;
  price_cents: number;
  absorb_fees: boolean;
  sales_start: SalesStart;
  sales_end: SalesEnd;
  event_status: EventStatus;
  event_starts_at: Date | null;
  event_ends_at: Date | null;
  event_published_at: Date | null;
  event_time_zone: string;
}

/** SQL for the catalogue schema. Every call runs inside a UnitOfWork transaction. */
@Injectable()
export class EventsRepository {
  async create(
    tx: pg.PoolClient,
    organisationId: string,
    template: EventTemplate,
    createdBy: string,
  ): Promise<EventRow> {
    const { rows } = await tx.query<EventRow>(
      `insert into catalogue.events (organisation_id, template, created_by)
       values ($1, $2, $3) returning ${EVENT_COLUMNS}`,
      [organisationId, template, createdBy],
    );
    return rows[0]!;
  }

  async listFor(tx: pg.PoolClient, organisationId: string): Promise<EventRow[]> {
    const { rows } = await tx.query<EventRow>(
      `select ${EVENT_COLUMNS} from catalogue.events
       where organisation_id = $1 order by updated_at desc limit 200`,
      [organisationId],
    );
    return rows;
  }

  /** The organisation's event, locked for update when `lock` is set. */
  async find(
    tx: pg.PoolClient,
    organisationId: string,
    eventId: string,
    lock = false,
  ): Promise<EventRow | null> {
    const { rows } = await tx.query<EventRow>(
      `select ${EVENT_COLUMNS} from catalogue.events
       where id = $1 and organisation_id = $2 ${lock ? 'for update' : ''}`,
      [eventId, organisationId],
    );
    return rows[0] ?? null;
  }

  /** Applies changes and bumps the version. The caller has locked the row and checked it. */
  async update(tx: pg.PoolClient, eventId: string, changes: EventChanges): Promise<void> {
    const entries = Object.entries(changes).filter(([, value]) => value !== undefined);
    const sets = entries.map(([column], i) => `${column} = $${i + 2}`);
    const values = entries.map(([column, value]) =>
      column === 'venue' && value !== null ? JSON.stringify(value) : value,
    );
    await tx.query(
      `update catalogue.events
       set ${[...sets, 'version = version + 1', 'updated_at = now()'].join(', ')}
       where id = $1`,
      [eventId, ...values],
    );
  }

  async setBanner(
    tx: pg.PoolClient,
    eventId: string,
    banner: { key: string; width: number; height: number } | null,
  ): Promise<void> {
    await tx.query(
      `update catalogue.events
       set banner_key = $2, banner_width = $3, banner_height = $4,
           version = version + 1, updated_at = now()
       where id = $1`,
      [eventId, banner?.key ?? null, banner?.width ?? null, banner?.height ?? null],
    );
  }

  /**
   * Makes the event live. The contact email stays exactly as the organiser left it: an empty one
   * stays empty, never filled from a member's sign-in email (SEC-20).
   */
  async publish(tx: pg.PoolClient, eventId: string, slug: string): Promise<void> {
    await tx.query(
      `update catalogue.events
       set status = 'published', slug = $2, published_at = now(),
           version = version + 1, updated_at = now()
       where id = $1`,
      [eventId, slug],
    );
  }

  async bumpVersion(tx: pg.PoolClient, eventId: string): Promise<void> {
    await tx.query(
      'update catalogue.events set version = version + 1, updated_at = now() where id = $1',
      [eventId],
    );
  }

  async ticketTypes(tx: pg.PoolClient, eventIds: string[]): Promise<TicketTypeRow[]> {
    if (eventIds.length === 0) return [];
    const { rows } = await tx.query<TicketTypeRow>(
      `select ${TICKET_TYPE_COLUMNS}
       from catalogue.ticket_types t
       join inventory.ticket_inventory i on i.ticket_type_id = t.id
       where t.event_id = any($1::uuid[]) order by t.position, t.created_at`,
      [eventIds],
    );
    return rows;
  }

  async addTicketType(
    tx: pg.PoolClient,
    event: { id: string; organisationId: string },
    input: TicketTypeInput,
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `insert into catalogue.ticket_types
         (event_id, organisation_id, name, capacity, max_per_order, price_cents, sales_start,
          sales_end, absorb_fees, position)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9,
         (select coalesce(max(position) + 1, 0) from catalogue.ticket_types where event_id = $1))
       returning id`,
      [
        event.id,
        event.organisationId,
        input.name,
        input.capacity,
        input.maxPerOrder,
        input.priceCents,
        JSON.stringify(input.salesStart),
        JSON.stringify(input.salesEnd),
        input.priceCents > 0 && (input.absorbFees ?? false),
      ],
    );
    return rows[0]!.id;
  }

  async updateTicketType(
    tx: pg.PoolClient,
    eventId: string,
    ticketTypeId: string,
    input: TicketTypeInput,
  ): Promise<boolean> {
    const { rowCount } = await tx.query(
      `update catalogue.ticket_types
       set name = $3, capacity = $4, max_per_order = $5, price_cents = $6, sales_start = $7,
           sales_end = $8,
           absorb_fees = case when $6::integer = 0 then false
                              else coalesce($9::boolean, absorb_fees) end,
           updated_at = now()
       where id = $2 and event_id = $1`,
      [
        eventId,
        ticketTypeId,
        input.name,
        input.capacity,
        input.maxPerOrder,
        input.priceCents,
        JSON.stringify(input.salesStart),
        JSON.stringify(input.salesEnd),
        input.absorbFees ?? null,
      ],
    );
    return rowCount === 1;
  }

  async publishedOrganisationId(tx: pg.PoolClient, slug: string): Promise<string | null> {
    const { rows } = await tx.query<{ organisation_id: string }>(
      "select organisation_id from catalogue.events where slug = $1 and status = 'published'",
      [slug],
    );
    return rows[0]?.organisation_id ?? null;
  }

  async removeTicketType(
    tx: pg.PoolClient,
    eventId: string,
    ticketTypeId: string,
  ): Promise<boolean> {
    const { rowCount } = await tx.query(
      'delete from catalogue.ticket_types where id = $2 and event_id = $1',
      [eventId, ticketTypeId],
    );
    return rowCount === 1;
  }

  // ---------- public reads: published events only, through the events_public policy ----------

  async findPublished(tx: pg.PoolClient, slug: string): Promise<PublicEventRow | null> {
    const { rows } = await tx.query<PublicEventRow>(
      `select ${PUBLIC_EVENT_COLUMNS} from catalogue.events where slug = $1 and status = 'published'`,
      [slug],
    );
    return rows[0] ?? null;
  }

  /** Private delivery fields, never part of the public event projection. */
  async ticketEmailDetails(tx: pg.PoolClient, eventId: string) {
    const { rows } = await tx.query<
      Pick<EventRow, 'contact_email' | 'cancellation_policy' | 'venue'>
    >(
      `select contact_email, cancellation_policy, venue from catalogue.events
       where id = $1 and status = 'published'`,
      [eventId],
    );
    return rows[0] ?? null;
  }

  /**
   * Server-only target for Ask the organiser (SEC-13). Reads contact_email for a published
   * slug; callers must never put that address in a response body.
   */
  async contactForwardTarget(
    tx: pg.PoolClient,
    slug: string,
  ): Promise<{ name: string; contact_email: string | null } | null> {
    const { rows } = await tx.query<{ name: string; contact_email: string | null }>(
      `select name, contact_email from catalogue.events
       where slug = $1 and status = 'published'`,
      [slug],
    );
    return rows[0] ?? null;
  }

  async findPublishedById(tx: pg.PoolClient, eventId: string): Promise<PublicEventRow | null> {
    const { rows } = await tx.query<PublicEventRow>(
      `select ${PUBLIC_EVENT_COLUMNS} from catalogue.events where id = $1 and status = 'published'`,
      [eventId],
    );
    return rows[0] ?? null;
  }

  /** The "from" candidates by catalogue.from_price_candidates(), the rule browse uses too. */
  async fromPriceCandidates(
    tx: pg.PoolClient,
    eventId: string,
    now: Date,
    includePaid: boolean,
  ): Promise<PriceCandidate[]> {
    const { rows } = await tx.query<PriceCandidate>(
      'select price_cents, absorb_fees from catalogue.from_price_candidates($1, $2, $3)',
      [eventId, now, includePaid],
    );
    return rows;
  }

  /**
   * Published events in a city that haven't started yet (online events show in every city),
   * soonest first. The `when` windows follow design's handoff (S1-5): wall-clock times in the
   * city's time zone, with a night running to 5:00 am. `now` is passed in so tests can pin it.
   */
  async browse(
    tx: pg.PoolClient,
    query: {
      city: string;
      timeZone: string;
      when?: 'tonight' | 'this_weekend' | 'next_7_days';
      price?: 'free' | 'paid';
      after?: { startsAt: string; id: string };
      limit: number;
      now: Date;
      includePaid?: boolean;
    },
  ): Promise<BrowseRow[]> {
    const { rows } = await tx.query<BrowseRow>(
      `with bounds as (
         -- A "night" runs to 5:00 am, so the day before 5:00 am is still yesterday.
         select $8::timestamptz as now_at,
                (($8::timestamptz at time zone $2) - interval '5 hours')::date as day
       ),
       days as (
         select now_at, day,
                -- The Friday of this weekend (Friday to Sunday) or, Monday to Thursday, the next.
                day + (5 - extract(isodow from day)::int) as friday
         from bounds
       ),
       window_ as (
         select now_at,
           case $3::text
             when 'tonight' then greatest(now_at, (day + time '17:00') at time zone $2)
             when 'this_weekend' then greatest(now_at, (friday + time '17:00') at time zone $2)
             else now_at
           end as from_at,
           case $3::text
             when 'tonight' then (day + 1 + time '05:00') at time zone $2
             when 'this_weekend' then (friday + 3 + time '05:00') at time zone $2
             when 'next_7_days' then (day + 8 + time '05:00') at time zone $2
           end as to_at
         from days
       ),
       priced as (
         select e.id, e.slug, e.name, e.starts_at, e.time_zone, e.template,
                case when e.venue ->> 'kind' = 'place' then e.venue ->> 'suburb' end as suburb,
                case when e.venue ->> 'kind' = 'place' then e.venue ->> 'name' end as venue_name,
                (e.venue ->> 'kind' = 'online') as online,
                e.banner_key, e.banner_width, e.banner_height, e.banner_focus_x, e.banner_focus_y,
                coalesce(
                  (select jsonb_agg(jsonb_build_object(
                            'price_cents', c.price_cents, 'absorb_fees', c.absorb_fees))
                     from catalogue.from_price_candidates(e.id, $8::timestamptz, $9::boolean) c),
                  '[]'::jsonb) as price_candidates
         from catalogue.events e
         where e.status = 'published' and (e.city = $1 or e.city is null)
           and ($9::boolean
                or not exists (select 1 from catalogue.ticket_types t
                                where t.event_id = e.id and t.price_cents > 0)
                or exists (select 1 from catalogue.ticket_types t
                            where t.event_id = e.id and t.price_cents = 0))
       )
       select p.* from priced p, window_ w
       where p.starts_at > w.now_at
         and ($3::text is null or (p.starts_at >= w.from_at and p.starts_at < w.to_at))
         and ($4::text is null
              or ($4 = 'free' and (jsonb_array_length(p.price_candidates) = 0
                   or exists (select 1 from jsonb_array_elements(p.price_candidates) c
                               where (c ->> 'price_cents')::integer = 0)))
              or ($4 = 'paid' and jsonb_array_length(p.price_candidates) > 0
                   and not exists (select 1 from jsonb_array_elements(p.price_candidates) c
                                    where (c ->> 'price_cents')::integer = 0)))
         and ($5::timestamptz is null or (p.starts_at, p.id) > ($5::timestamptz, $6::uuid))
       order by p.starts_at, p.id
       limit $7`,
      [
        query.city,
        query.timeZone,
        query.when ?? null,
        query.price ?? null,
        query.after?.startsAt ?? null,
        query.after?.id ?? null,
        query.limit,
        query.now,
        query.includePaid ?? false,
      ],
    );
    return rows;
  }

  async findTicketTypeSummary(
    tx: pg.PoolClient,
    ticketTypeId: string,
  ): Promise<TicketTypeSummaryRow | null> {
    const { rows } = await tx.query<TicketTypeSummaryRow>(
      `select t.id, t.event_id, t.organisation_id, t.name, t.capacity, t.max_per_order, t.price_cents,
              t.absorb_fees, t.sales_start, t.sales_end, e.status as event_status, e.starts_at as event_starts_at,
              e.ends_at as event_ends_at, e.published_at as event_published_at, e.time_zone as event_time_zone
       from catalogue.ticket_types t
       join catalogue.events e on e.id = t.event_id
       where t.id = $1`,
      [ticketTypeId],
    );
    return rows[0] ?? null;
  }
}
