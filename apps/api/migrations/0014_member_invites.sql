-- SEC-7: pending member invites. Membership is created only when the invitee accepts.
-- Numbered 0014 so it does not collide with S3-2's 0013_check_ins on the open check-in PR.
--
-- Tokens are 256-bit secrets; only their SHA-256 is stored (same as magic links). Soft-cancel
-- via cancelled_at, so ot_app needs no DELETE grant. Peek/accept look up by token hash through
-- a SECURITY DEFINER function because the invitee has no organisation context yet; FORCE RLS
-- would otherwise hide the row. The function is locked to identity + pg_temp (SEC checklist).

create table identity.member_invites (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references identity.organisations (id) on delete cascade,
  email citext not null check (length(email) <= 254),
  role identity.role not null,
  token_hash bytea not null unique,
  invited_by_user_id uuid references identity.users (id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (accepted_at is null or cancelled_at is null)
);

-- One live invite per email in an organisation. Cancelled or accepted rows stay for audit.
create unique index member_invites_org_email_live_idx
  on identity.member_invites (organisation_id, email)
  where accepted_at is null and cancelled_at is null;

create index member_invites_org_pending_idx
  on identity.member_invites (organisation_id, created_at)
  where accepted_at is null and cancelled_at is null;

alter table identity.member_invites enable row level security;
alter table identity.member_invites force row level security;

-- Organisers manage invites inside the current organisation.
create policy member_invites_tenant on identity.member_invites to ot_app
  using (organisation_id = identity.current_organisation_id())
  with check (organisation_id = identity.current_organisation_id());

create policy member_invites_worker on identity.member_invites to ot_worker
  using (true) with check (true);

-- Owner policy: only so SECURITY DEFINER helpers (and migrations) can resolve a token hash
-- under FORCE RLS. ot_app never connects as the owner.
create policy member_invites_owner on identity.member_invites to current_user
  using (true) with check (true);

-- Returns the invite row for a token hash, or no rows. Used by peek/accept before the
-- organisation scope is known. Reason for SECURITY DEFINER: FORCE RLS hides every invite
-- from ot_app without an organisation_id, and we must not open SELECT with using(true).
create function identity.lookup_member_invite(p_token_hash bytea)
  returns table (
    id uuid,
    organisation_id uuid,
    email citext,
    role identity.role,
    expires_at timestamptz,
    accepted_at timestamptz,
    cancelled_at timestamptz
  )
  language sql
  security definer
  set search_path = identity, pg_temp
  stable
as $$
  -- No join to organisations: FORCE RLS would hide that table from the owner without a
  -- broad owner policy. Callers set app.organisation_id from organisation_id and read the name.
  select i.id,
         i.organisation_id,
         i.email,
         i.role,
         i.expires_at,
         i.accepted_at,
         i.cancelled_at
    from identity.member_invites i
   where i.token_hash = p_token_hash
$$;

revoke all on function identity.lookup_member_invite(bytea) from public;
grant execute on function identity.lookup_member_invite(bytea) to ot_app, ot_worker;

grant select, insert, update on identity.member_invites to ot_app;
grant select, insert, update, delete on identity.member_invites to ot_worker;
