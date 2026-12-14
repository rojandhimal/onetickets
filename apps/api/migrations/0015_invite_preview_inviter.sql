-- S3-1: expose who sent a member invite on the public preview (handoff 9a).
-- Return type change needs drop; CREATE OR REPLACE cannot alter OUT columns.

drop function if exists identity.lookup_member_invite(bytea);

create function identity.lookup_member_invite(p_token_hash bytea)
  returns table (
    id uuid,
    organisation_id uuid,
    email citext,
    role identity.role,
    invited_by_user_id uuid,
    expires_at timestamptz,
    accepted_at timestamptz,
    cancelled_at timestamptz
  )
  language sql
  security definer
  set search_path = identity, pg_temp
  stable
as $$
  select i.id,
         i.organisation_id,
         i.email,
         i.role,
         i.invited_by_user_id,
         i.expires_at,
         i.accepted_at,
         i.cancelled_at
    from identity.member_invites i
   where i.token_hash = p_token_hash
$$;

revoke all on function identity.lookup_member_invite(bytea) from public;
grant execute on function identity.lookup_member_invite(bytea) to ot_app, ot_worker;
