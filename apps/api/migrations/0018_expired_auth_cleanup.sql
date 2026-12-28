-- SEC-9: scheduled cleanup of spent and expired authentication data.
-- Numbered 0018; depends on S4-2's 0017_ticket_pricing.sql.
--
-- Reason for SECURITY DEFINER: ot_app deliberately has no DELETE permission on credentials and
-- sessions, and the API has no worker login. This function deletes only rows that are already
-- unusable, in bounded batches, and returns only counts. The owner policies below expose only
-- those same rows to the function owner under FORCE ROW LEVEL SECURITY.

create policy magic_links_cleanup_select on identity.magic_links for select to current_user
  using (used_at is not null or expires_at <= now());
create policy magic_links_cleanup_lock on identity.magic_links for update to current_user
  using (used_at is not null or expires_at <= now()) with check (used_at is not null or expires_at <= now());
create policy magic_links_cleanup_delete on identity.magic_links for delete to current_user
  using (used_at is not null or expires_at <= now());

create policy attendee_links_cleanup_select on identity.attendee_links for select to current_user
  using (used_at is not null or expires_at <= now());
create policy attendee_links_cleanup_lock on identity.attendee_links for update to current_user
  using (used_at is not null or expires_at <= now()) with check (used_at is not null or expires_at <= now());
create policy attendee_links_cleanup_delete on identity.attendee_links for delete to current_user
  using (used_at is not null or expires_at <= now());

create policy oauth_states_cleanup_select on identity.oauth_states for select to current_user
  using (used_at is not null or expires_at <= now());
create policy oauth_states_cleanup_lock on identity.oauth_states for update to current_user
  using (used_at is not null or expires_at <= now()) with check (used_at is not null or expires_at <= now());
create policy oauth_states_cleanup_delete on identity.oauth_states for delete to current_user
  using (used_at is not null or expires_at <= now());

create policy sessions_cleanup_select on identity.sessions for select to current_user
  using (revoked_at is not null or expires_at <= now() or last_seen_at <= now() - interval '7 days');
create policy sessions_cleanup_lock on identity.sessions for update to current_user
  using (revoked_at is not null or expires_at <= now() or last_seen_at <= now() - interval '7 days') with check (revoked_at is not null or expires_at <= now() or last_seen_at <= now() - interval '7 days');
create policy sessions_cleanup_delete on identity.sessions for delete to current_user
  using (revoked_at is not null or expires_at <= now() or last_seen_at <= now() - interval '7 days');

create policy attendee_sessions_cleanup_select on identity.attendee_sessions for select to current_user
  using (revoked_at is not null or expires_at <= now() or last_seen_at <= now() - interval '7 days');
create policy attendee_sessions_cleanup_lock on identity.attendee_sessions for update to current_user
  using (revoked_at is not null or expires_at <= now() or last_seen_at <= now() - interval '7 days') with check (revoked_at is not null or expires_at <= now() or last_seen_at <= now() - interval '7 days');
create policy attendee_sessions_cleanup_delete on identity.attendee_sessions for delete to current_user
  using (revoked_at is not null or expires_at <= now() or last_seen_at <= now() - interval '7 days');

create policy rate_limits_cleanup_select on identity.rate_limits for select to current_user
  using (window_start <= now() - interval '24 hours');
create policy rate_limits_cleanup_lock on identity.rate_limits for update to current_user
  using (window_start <= now() - interval '24 hours') with check (window_start <= now() - interval '24 hours');
create policy rate_limits_cleanup_delete on identity.rate_limits for delete to current_user
  using (window_start <= now() - interval '24 hours');

create function identity.cleanup_expired_auth_data(p_batch integer default 1000)
  returns table (cleanup_kind text, deleted_count integer)
  language plpgsql
  security definer
  set search_path = identity, pg_temp
as $$
declare
  n integer;
begin
  if p_batch is null or p_batch < 1 or p_batch > 1000 then
    raise exception 'cleanup batch size must be between 1 and 1000';
  end if;

  -- Only one API instance cleans at a time. No rows means another instance holds the lock.
  if not pg_try_advisory_xact_lock(7340009) then
    return;
  end if;


  with doomed as (
    select c.token_hash
      from identity.magic_links c
     where c.used_at is not null or c.expires_at <= now()
     limit p_batch
       for update skip locked
  )
  delete from identity.magic_links t
   using doomed d
   where t.token_hash = d.token_hash
     and (t.used_at is not null or t.expires_at <= now());
  get diagnostics n = row_count;
  cleanup_kind := 'magic_links';
  deleted_count := n;
  return next;


  with doomed as (
    select c.token_hash
      from identity.attendee_links c
     where c.used_at is not null or c.expires_at <= now()
     limit p_batch
       for update skip locked
  )
  delete from identity.attendee_links t
   using doomed d
   where t.token_hash = d.token_hash
     and (t.used_at is not null or t.expires_at <= now());
  get diagnostics n = row_count;
  cleanup_kind := 'attendee_links';
  deleted_count := n;
  return next;


  with doomed as (
    select c.binding_hash
      from identity.oauth_states c
     where c.used_at is not null or c.expires_at <= now()
     limit p_batch
       for update skip locked
  )
  delete from identity.oauth_states t
   using doomed d
   where t.binding_hash = d.binding_hash
     and (t.used_at is not null or t.expires_at <= now());
  get diagnostics n = row_count;
  cleanup_kind := 'oauth_states';
  deleted_count := n;
  return next;


  with doomed as (
    select c.token_hash
      from identity.sessions c
     where c.revoked_at is not null or c.expires_at <= now() or c.last_seen_at <= now() - interval '7 days'
     limit p_batch
       for update skip locked
  )
  delete from identity.sessions t
   using doomed d
   where t.token_hash = d.token_hash
     and (t.revoked_at is not null or t.expires_at <= now() or t.last_seen_at <= now() - interval '7 days');
  get diagnostics n = row_count;
  cleanup_kind := 'sessions';
  deleted_count := n;
  return next;


  with doomed as (
    select c.token_hash
      from identity.attendee_sessions c
     where c.revoked_at is not null or c.expires_at <= now() or c.last_seen_at <= now() - interval '7 days'
     limit p_batch
       for update skip locked
  )
  delete from identity.attendee_sessions t
   using doomed d
   where t.token_hash = d.token_hash
     and (t.revoked_at is not null or t.expires_at <= now() or t.last_seen_at <= now() - interval '7 days');
  get diagnostics n = row_count;
  cleanup_kind := 'attendee_sessions';
  deleted_count := n;
  return next;


  with doomed as (
    select c.key, c.window_start
      from identity.rate_limits c
     where c.window_start <= now() - interval '24 hours'
     limit p_batch
       for update skip locked
  )
  delete from identity.rate_limits t
   using doomed d
   where t.key = d.key and t.window_start = d.window_start
     and (t.window_start <= now() - interval '24 hours');
  get diagnostics n = row_count;
  cleanup_kind := 'rate_limits';
  deleted_count := n;
  return next;

end
$$;

revoke all on function identity.cleanup_expired_auth_data(integer) from public;
grant execute on function identity.cleanup_expired_auth_data(integer) to ot_app, ot_worker;
