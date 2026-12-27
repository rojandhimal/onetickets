-- S4-2: fees are passed on to the buyer by default; an organiser may absorb them per ticket type.
-- Existing ticket types keep the default. The existing price_cents column is a bounded whole
-- number (0 to 1,000,000 cents); it stays integer so a rollback to the previous api still reads it.

alter table catalogue.ticket_types
  add column absorb_fees boolean not null default false,
  add column currency text not null default 'AUD' check (currency = 'AUD');

grant update (absorb_fees) on catalogue.ticket_types to ot_app;

-- Candidates for the "from" price: the cheapest base price for each fee mode among the ticket
-- types on sale at `at`, or among all visible types when none is on sale. Each mode's all-in price
-- only rises with the base price, so the api prices these candidates with the one pricing function
-- and takes the lowest. No fee is computed in SQL.
-- p_include_paid is false while FEATURE_PAID_TICKETS is off: paid types are then hidden.
create function catalogue.from_price_candidates(
  p_event_id uuid, at timestamptz, p_include_paid boolean
) returns table (price_cents integer, absorb_fees boolean)
  language sql stable
  set search_path = catalogue, pg_temp
  as $$
    with visible as (
      select t.price_cents, t.absorb_fees, catalogue.ticket_on_sale(t, e, at) as on_sale
        from catalogue.ticket_types t join catalogue.events e on e.id = t.event_id
       where t.event_id = p_event_id
         and (p_include_paid or t.price_cents = 0)
    ),
    chosen as (
      select v.price_cents, v.absorb_fees
        from visible v
       where v.on_sale
          or not exists (select 1 from visible s where s.on_sale)
    )
    select min(c.price_cents), c.absorb_fees
      from chosen c
     group by c.absorb_fees
  $$;

revoke all on function catalogue.from_price_candidates(uuid, timestamptz, boolean) from public;
grant execute on function catalogue.from_price_candidates(uuid, timestamptz, boolean)
  to ot_app, ot_worker;

-- Serialises a price change with checkout, which locks the same inventory row when it converts a
-- hold. Free checkout therefore cannot issue a ticket whose price changed to paid concurrently.
create function catalogue.lock_inventory_for_price_change() returns trigger
  language plpgsql
  set search_path = catalogue, inventory, pg_temp
  as $$
  begin
    -- Free tickets have no fees, including when an older api changes a paid type to free.
    if new.price_cents = 0 then
      new.absorb_fees := false;
    end if;
    if new.price_cents is distinct from old.price_cents
       or new.absorb_fees is distinct from old.absorb_fees then
      perform 1 from inventory.ticket_inventory i
       where i.ticket_type_id = new.id
       for update;
    end if;
    return new;
  end;
  $$;
revoke all on function catalogue.lock_inventory_for_price_change() from public;

create trigger ticket_types_price_lock before update on catalogue.ticket_types
  for each row execute function catalogue.lock_inventory_for_price_change();

-- The buyer's receipt keeps the price at the time of booking, even if the organiser or the fee
-- schedule changes it later. Existing orders and orders from the previous api are free.
-- These columns inherit checkout.orders' row-level security and append-only grants.
alter table checkout.orders
  add column currency text not null default 'AUD' check (currency = 'AUD'),
  add column ticket_price_cents bigint not null default 0
    check (ticket_price_cents between 0 and 9007199254740991),
  add column buyer_fees_cents bigint not null default 0
    check (buyer_fees_cents between 0 and 9007199254740991),
  add column buyer_pays_cents bigint not null default 0
    check (buyer_pays_cents between 0 and 9007199254740991),
  add constraint orders_buyer_total check (buyer_pays_cents = ticket_price_cents + buyer_fees_cents);
