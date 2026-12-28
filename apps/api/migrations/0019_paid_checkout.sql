-- S4-3: paid checkout, without paid tickets. A buyer can hold paid tickets and pay for an order;
-- issuing the tickets stays refused by 0017's triggers on ticketing.tickets until S4-4 replaces
-- them with a check of payments.confirmations (docs/backend/pricing.md).

-- ---------- holds ----------

-- The face price the api showed when it made the hold. An api that doesn't know about paid holds
-- (before S4-3, or after a rollback) leaves it at 0, so the check below still refuses it paid
-- tickets, exactly as 0017 did. ot_app may insert it but has no UPDATE on it.
alter table inventory.holds
  add column accepted_price_cents integer not null default 0
    check (accepted_price_cents between 0 and 1000000);

create function inventory.guard_hold_price() returns trigger
  language plpgsql
  set search_path = inventory, catalogue, pg_temp
  as $$
  declare
    price integer;
  begin
    -- Price changes lock the same inventory row (catalogue.lock_inventory_for_price_change).
    perform 1 from inventory.ticket_inventory i
     where i.ticket_type_id = new.ticket_type_id
       for update;
    if not found then
      raise exception 'ticket type % is not available', new.ticket_type_id
        using errcode = 'check_violation';
    end if;

    -- A separate statement sees a price change that committed while this transaction waited.
    select t.price_cents into price
      from catalogue.ticket_types t
     where t.id = new.ticket_type_id;
    if price is null then
      raise exception 'ticket type % is not available', new.ticket_type_id
        using errcode = 'check_violation';
    end if;

    if new.accepted_price_cents = 0 and price <> 0 then
      raise exception 'paid tickets require payment'
        using errcode = 'check_violation', constraint = 'paid_tickets_require_payment';
    end if;
    -- Only when the hold is made. A paid hold may be extended after a price change, because the
    -- buyer may already be paying the price they agreed to; checkout compares prices before each
    -- payment attempt.
    if tg_op = 'INSERT' and new.accepted_price_cents <> price then
      raise exception 'the ticket price changed'
        using errcode = 'check_violation', constraint = 'hold_price_changed';
    end if;
    return null;
  end;
  $$;
revoke all on function inventory.guard_hold_price() from public;

-- Swapped in this migration's transaction, so there is no moment without a check.
drop trigger holds_require_free on inventory.holds;
drop trigger holds_require_free_on_renewal on inventory.holds;
create trigger holds_check_price after insert on inventory.holds
  for each row execute function inventory.guard_hold_price();
create trigger holds_check_price_on_renewal after update on inventory.holds
  for each row
  when (new.expires_at > old.expires_at)
  execute function inventory.guard_hold_price();

-- 0017 only locked the inventory row. Writing it as well means a checkout running at repeatable
-- read or serializable fails with a serialization error instead of reading the old price.
create or replace function catalogue.lock_inventory_for_price_change() returns trigger
  language plpgsql
  set search_path = catalogue, inventory, pg_temp
  as $$
  begin
    if new.price_cents = 0 then
      new.absorb_fees := false;
    end if;
    if new.price_cents is distinct from old.price_cents
       or new.absorb_fees is distinct from old.absorb_fees then
      update inventory.ticket_inventory
         set updated_at = now()
       where ticket_type_id = new.id;
    end if;
    return new;
  end;
  $$;

-- ---------- orders ----------

-- The full fee breakdown at the time of booking. Free orders, including those from the previous
-- api, are all zeros.
alter table checkout.orders
  add column requires_payment boolean not null default false,
  add column booking_fee_cents bigint not null default 0 check (booking_fee_cents >= 0),
  add column processing_fee_cents bigint not null default 0 check (processing_fee_cents >= 0),
  add column added_gst_cents bigint not null default 0 check (added_gst_cents >= 0),
  add column platform_revenue_cents bigint not null default 0 check (platform_revenue_cents >= 0),
  add column organiser_net_cents bigint not null default 0 check (organiser_net_cents >= 0),
  add column ticket_gst_cents bigint not null default 0 check (ticket_gst_cents >= 0),
  add constraint orders_fee_total check (
    platform_revenue_cents = booking_fee_cents + processing_fee_cents + added_gst_cents
  ),
  add constraint orders_split check (
    organiser_net_cents + platform_revenue_cents = buyer_pays_cents
  ),
  add constraint orders_payment_amount check (requires_payment = (buyer_pays_cents > 0));

-- An order waiting for payment isn't a booking yet, so organisers and the attendee portal don't
-- see it, in this api or the previous one. The buyer's own order key still opens it. S4-4 widens
-- both policies to orders that have a row in payments.confirmations.
drop policy orders_tenant on checkout.orders;
create policy orders_tenant on checkout.orders for select to ot_app
  using (organisation_id = identity.current_organisation_id() and not requires_payment);
drop policy orders_attendee on checkout.orders;
create policy orders_attendee on checkout.orders for select to ot_app
  using (buyer_email = identity.current_attendee_email() and not requires_payment);

-- One line per hold, with that line's share of every amount on the order.
create table checkout.order_lines (
  order_id uuid not null references checkout.orders (id),
  -- A hold pays for one order only, whatever idempotency key the request used.
  hold_id uuid not null unique references inventory.holds (id),
  organisation_id uuid not null,
  ticket_type_id uuid not null references catalogue.ticket_types (id),
  quantity integer not null check (quantity >= 1),
  price_cents bigint not null check (price_cents >= 0),
  absorb_fees boolean not null,
  ticket_price_cents bigint not null check (ticket_price_cents = price_cents * quantity),
  booking_fee_cents bigint not null check (booking_fee_cents >= 0),
  processing_fee_cents bigint not null check (processing_fee_cents >= 0),
  added_gst_cents bigint not null check (added_gst_cents >= 0),
  buyer_fees_cents bigint not null check (buyer_fees_cents >= 0),
  buyer_pays_cents bigint not null
    check (buyer_pays_cents = ticket_price_cents + buyer_fees_cents),
  platform_revenue_cents bigint not null
    check (platform_revenue_cents = booking_fee_cents + processing_fee_cents + added_gst_cents),
  organiser_net_cents bigint not null
    check (organiser_net_cents >= 0
           and organiser_net_cents + platform_revenue_cents = buyer_pays_cents),
  ticket_gst_cents bigint not null check (ticket_gst_cents >= 0),
  primary key (order_id, hold_id)
);
create index order_lines_ticket_type_idx on checkout.order_lines (ticket_type_id);
alter table checkout.order_lines enable row level security;
alter table checkout.order_lines force row level security;
create policy order_lines_buyer on checkout.order_lines for select to ot_app
  using (order_id = checkout.current_order_id());
create policy order_lines_create on checkout.order_lines for insert to ot_app
  with check (
    order_id = checkout.current_order_id()
    and exists (
      select 1 from checkout.orders o
       where o.id = order_lines.order_id and o.organisation_id = order_lines.organisation_id
    )
  );
grant select, insert on checkout.order_lines to ot_app;

-- ---------- payments ----------

-- Writes proof of payment, and nothing else does. S4-4 gives the verified Stripe webhook its own
-- database login with this role; the api's checkout login (ot_app) must never be granted it.
do $$
begin
  if not exists (select from pg_roles where rolname = 'ot_payments') then
    create role ot_payments nologin;
  end if;
end
$$;

create schema payments;
grant usage on schema payments to ot_app, ot_payments;

-- One PaymentIntent per order (INV-7): Stripe lets a PaymentIntent succeed only once, so one
-- order can't be charged twice however many times the buyer tries.
create table payments.payment_intents (
  order_id uuid primary key references checkout.orders (id),
  organisation_id uuid not null,
  -- The seller's connected account when the order was made (ADR 0010).
  stripe_account_id text not null check (stripe_account_id ~ '^acct_'),
  currency text not null default 'AUD' check (currency = 'AUD'),
  amount_cents bigint not null check (amount_cents > 0),
  application_fee_cents bigint not null
    check (application_fee_cents between 0 and amount_cents),
  -- Null until Stripe has answered.
  payment_intent_id text unique check (payment_intent_id ~ '^pi_'),
  -- The one 5-minute extension for the bank's check.
  hold_extended_at timestamptz,
  created_at timestamptz not null default now()
);

-- Each try at paying. What Stripe told us at the time, for limits and for the buyer's screen. It
-- is NOT proof of payment: ot_app writes it.
create table payments.attempts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references payments.payment_intents (order_id),
  number integer not null check (number >= 1),
  -- SHA-256 of Stripe's single-use confirmation token, so a repeated request finds its attempt.
  token_hash bytea not null check (octet_length(token_hash) = 32),
  status text not null default 'started' check (
    status in ('started', 'requires_action', 'submitted', 'declined', 'failed', 'abandoned')
  ),
  -- A coarse reason we show the buyer, never the bank's raw code.
  reason text check (length(reason) <= 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, number),
  unique (order_id, token_hash)
);

-- Proof that Stripe took the money, from a verified payment_intent.succeeded webhook (S4-4).
create table payments.confirmations (
  payment_intent_id text primary key
    references payments.payment_intents (payment_intent_id),
  order_id uuid not null unique references payments.payment_intents (order_id),
  stripe_event_id text not null unique check (stripe_event_id ~ '^evt_'),
  currency text not null check (currency = 'AUD'),
  amount_cents bigint not null check (amount_cents > 0),
  confirmed_at timestamptz not null default now()
);

alter table payments.payment_intents enable row level security;
alter table payments.payment_intents force row level security;
alter table payments.attempts enable row level security;
alter table payments.attempts force row level security;
alter table payments.confirmations enable row level security;
alter table payments.confirmations force row level security;

-- Checkout reaches only the order its request proved access to. Organisers have no access yet.
create policy payment_intents_order on payments.payment_intents to ot_app
  using (order_id = checkout.current_order_id())
  with check (
    order_id = checkout.current_order_id()
    and exists (
      select 1 from checkout.orders o
       where o.id = payment_intents.order_id
         and o.organisation_id = payment_intents.organisation_id
         and o.requires_payment
         and o.buyer_pays_cents = payment_intents.amount_cents
         and o.platform_revenue_cents = payment_intents.application_fee_cents
    )
  );
create policy attempts_order on payments.attempts to ot_app
  using (order_id = checkout.current_order_id())
  with check (order_id = checkout.current_order_id());
create policy confirmations_order on payments.confirmations for select to ot_app
  using (order_id = checkout.current_order_id());

create policy payment_intents_payments on payments.payment_intents for select to ot_payments
  using (true);
create policy confirmations_payments on payments.confirmations to ot_payments
  using (true) with check (true);

grant select, insert, update (payment_intent_id, hold_extended_at)
  on payments.payment_intents to ot_app;
grant select, insert, update (status, reason, updated_at) on payments.attempts to ot_app;
-- Read only: checkout can see that an order was paid but can never say so itself.
grant select on payments.confirmations to ot_app;
grant select on payments.payment_intents to ot_payments;
grant select, insert on payments.confirmations to ot_payments;

-- ---------- the seller ----------

-- What the seller line shows, from the connected account. Business details, never a person's name.
alter table identity.organisations
  add column stripe_business_name text
    check (stripe_business_name is null or length(stripe_business_name) between 1 and 200),
  add column stripe_statement_descriptor text
    check (stripe_statement_descriptor is null
           or length(stripe_statement_descriptor) between 1 and 40);
