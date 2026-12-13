-- Check-ins at the door (S3-2 / INV-6). One active check-in per ticket: a second scan returns
-- already_in with the earlier door and time. Offline sync (S3-3) will reuse client_check_in_id.

create table ticketing.check_ins (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  event_id uuid not null references catalogue.events (id),
  ticket_id uuid not null references ticketing.tickets (id),
  door_name text not null check (char_length(door_name) between 1 and 64),
  scanned_by uuid not null references identity.users (id),
  scanned_at timestamptz not null default now(),
  source text not null check (source in ('scan', 'name_search', 'offline_sync')),
  -- Client-generated id for offline / retry idempotency. Unique per event when set.
  client_check_in_id uuid
);

-- INV-6: one active check-in per ticket.
create unique index check_ins_one_per_ticket on ticketing.check_ins (ticket_id);
create unique index check_ins_client_id_per_event
  on ticketing.check_ins (event_id, client_check_in_id)
  where client_check_in_id is not null;
create index check_ins_event_idx on ticketing.check_ins (event_id, scanned_at desc);

alter table ticketing.check_ins enable row level security;
alter table ticketing.check_ins force row level security;

create policy check_ins_tenant on ticketing.check_ins for select to ot_app
  using (organisation_id = identity.current_organisation_id());

create policy check_ins_insert on ticketing.check_ins for insert to ot_app
  with check (
    organisation_id = identity.current_organisation_id()
    and scanned_by = identity.current_user_id()
    and exists (
      select 1 from ticketing.tickets t
      where t.id = check_ins.ticket_id
        and t.event_id = check_ins.event_id
        and t.organisation_id = check_ins.organisation_id
        and t.revoked_at is null
        and t.signature is not null
    )
  );

-- No update or delete: a check-in is permanent; organiser tools later flag duplicates.
grant select,
  insert (organisation_id, event_id, ticket_id, door_name, scanned_by, source, client_check_in_id)
  on ticketing.check_ins to ot_app;
