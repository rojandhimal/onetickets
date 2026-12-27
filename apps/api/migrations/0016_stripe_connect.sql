-- S4-1: Stripe Connect Express state on the organisation (ADR 0010).
-- ABN and bank details stay in Stripe; we only cache charge/payout readiness and a display
-- last-four for the organiser payouts card.

alter table identity.organisations
  add column stripe_account_id text
    check (stripe_account_id is null or stripe_account_id ~ '^acct_'),
  add column stripe_charges_enabled boolean not null default false,
  add column stripe_payouts_enabled boolean not null default false,
  add column stripe_details_submitted boolean not null default false,
  add column stripe_bank_last4 text
    check (stripe_bank_last4 is null or stripe_bank_last4 ~ '^[0-9]{4}$'),
  add column stripe_bank_name text
    check (stripe_bank_name is null or length(stripe_bank_name) between 1 and 80),
  add column stripe_updated_at timestamptz;

create unique index organisations_stripe_account_id_uidx
  on identity.organisations (stripe_account_id)
  where stripe_account_id is not null;

-- Webhooks have no user/org session. Update Connect fields by Stripe account id as the
-- table owner (FORCE RLS), returning the organisation id or null when unknown.
create function identity.apply_stripe_connect_snapshot(
  p_account_id text,
  p_charges_enabled boolean,
  p_payouts_enabled boolean,
  p_details_submitted boolean,
  p_bank_last4 text,
  p_bank_name text
) returns uuid
  language plpgsql
  security definer
  set search_path = identity, pg_temp
as $$
declare
  v_id uuid;
begin
  update identity.organisations
     set stripe_charges_enabled = p_charges_enabled,
         stripe_payouts_enabled = p_payouts_enabled,
         stripe_details_submitted = p_details_submitted,
         stripe_bank_last4 = p_bank_last4,
         stripe_bank_name = p_bank_name,
         stripe_updated_at = now(),
         updated_at = now()
   where stripe_account_id = p_account_id
   returning id into v_id;
  return v_id;
end;
$$;

revoke all on function identity.apply_stripe_connect_snapshot(
  text, boolean, boolean, boolean, text, text
) from public;
grant execute on function identity.apply_stripe_connect_snapshot(
  text, boolean, boolean, boolean, text, text
) to ot_app, ot_worker;
