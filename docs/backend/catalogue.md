# Catalogue

Events and their ticket types: organisers create, autosave and publish them (S1-1 to S1-3), and
anyone can read published events and browse them by city and time (S1-5). Owners and admins use
the organiser routes; the public event page and browse use the public ones.

## Responsibilities

- Owns the `catalogue` schema (events, ticket types) and the `inventory` schema (one inventory
  row per ticket type).
- Stores descriptions and names as plain text (SEC-3), resolves `place` venues on the server from
  `PlacesProvider.get(placeId)` (`422 unknown_place` if missing), refuses moving a live event's
  `startsAt` into the past (`422 starts_in_past`), and stores banners as re-encoded images.
- Does not take bookings, hold or sell tickets: that is Sprint 2's orders module, which will
  change `sold` and `held` through the inventory row with one conditional update (ADR 0007).

## Public surface

| Export                   | What it does                                                   |
| ------------------------ | -------------------------------------------------------------- |
| `CatalogueModule`        | The Nest module with the routes below                          |
| `EventsService`          | Public methods for events, browse, and ticket type summary     |
| `TicketTypeSummary`      | Summary interface exported for inventory holds validation      |
| `BannerStorage`          | Interface for where banners live (local disk or S3)            |
| `LocalDiskBannerStorage` | The development implementation, under `BANNER_DIR`             |
| `S3BannerStorage`        | AWS: the uploads bucket under `banners/` (`BANNER_STORAGE=s3`) |

## HTTP endpoints

See [docs/api/events.md](../api/events.md). Request and response schemas:
`packages/shared/src/api/events.ts`.

## Data

Schema `catalogue`:

- `events`: one row per event, draft or published. `version` is bumped on every change (autosave
  conflict check). A published event must have a slug, name, times and venue (CHECK). `city` is
  copied from a place venue for browse; online events have none and show in every city.
- `ticket_types`: belongs to an event, with `organisation_id` repeated so RLS needs no join.
  Capacity 1 to 100,000, max per order at most the capacity, price in whole cents up to
  1,000,000 (A$10,000, `ticket_types_price_limit`). `currency` is `AUD`; `absorb_fees` says whether
  the organiser pays the fees ([pricing](pricing.md)).

Schema `inventory`:

- `ticket_inventory`: one row per ticket type with `capacity`, `sold` and `held`.

Invariants the database enforces:

- **INV-1:** `sold >= 0 and held >= 0 and sold + held <= capacity`
  (`ticket_inventory_within_capacity`). Triggers on `ticket_types` create the inventory row with
  the ticket type, copy capacity changes to it in the same transaction (so capacity can't drop
  below what is sold or held), and refuse deleting a type with tickets sold or held. Neither app
  role may delete an inventory row. Tested in `test/catalogue.int.test.ts` ("never lets
  oversell"), which sends raw updates as `ot_app` that must fail.
- Row-level security is forced on every table. `ot_app` sees its own organisation's rows, plus
  published events (`events_public`), their ticket types and their inventory for the public routes.
  Because Postgres RLS is row-level, the public repository queries (`EventsRepository.findPublished`
  and `EventsRepository.browse`) also narrow the column projection in SQL (`PUBLIC_EVENT_COLUMNS`
  and the browse card projection): SQL computes `catalogue.organiser_name(organisation_id) as organiser_name`,
  `(contact_email is not null) as has_contact_email`, and strips an online venue's `url` before the
  row leaves Postgres, so `organisation_id`, `contact_email` and the online `url` are never read
  into the API process on public routes. `catalogue.organiser_name()` returns an organisation's
  name only when it has a published event; it runs as `ot_public_reader`, a role nobody logs in as.
  Tested in `test/rls.int.test.ts` and `test/catalogue.int.test.ts`.

## Banner upload limits (SEC-15)

`EventsController.setBanner` counts uploads with the existing `RateLimiter` and
`identity.rate_limits` table, under a SHA-256 key derived from the session's user id. The limit is
20 attempts per user per 15-minute rolling window, shared by every API instance and by all of the
user's organisations. If the counter cannot be read, the upload fails. Once the limit is reached,
refused banner uploads do not write to the counter (SEC-29).

After the rate limit, and before taking an upload slot or reading the body, the controller checks
under RLS that the event belongs to the caller's organisation. A missing event and another
organisation's event, published or not, both get the same `404 event_not_found`. The service
checks again before processing and storing, and locks the event when saving.

Before reading the body, the controller also admits at most two in-flight uploads per user and
eight per API process. The client must send the whole body within 60 seconds, with no pause of
15 seconds between chunks; otherwise the API returns `408 upload_timeout`, closes the connection
and releases the slot. These deadlines apply only while receiving the body. `processBanner` runs one image job at a time per process, from reading
metadata through encoding the banner and its link preview, with a FIFO queue of at most seven
waiting jobs. Slots are released in `finally` blocks on success and on errors. Concurrency is per
API process; the per-user rate limit is shared across processes through Postgres. See
[the API docs](../api/events.md).

## Configuration

| Variable               | Required    | Local value   | What it does                          |
| ---------------------- | ----------- | ------------- | ------------------------------------- |
| `FEATURE_PAID_TICKETS` | no (off)    | unset         | `on` allows ticket prices above 0     |
| `BANNER_DIR`           | no          | `var/banners` | Where local-disk banners are stored   |
| `PLACES_PROVIDER`      | no (`fake`) | `fake`        | Venue lookup provider                 |
| `REVALIDATE_SECRET`    | no (off)    | unset         | Tells the web app a live page changed |

See [environment.md](environment.md) for the full list.

## How to run and test it locally

`pnpm --filter @onetickets/api test` runs the unit tests (sanitiser, sales windows, publish
checklist, banners). `pnpm --filter @onetickets/api test:integration` needs Postgres and
`MIGRATION_DATABASE_URL`; `test/catalogue.int.test.ts`, `test/browse-window.int.test.ts` (time
windows from design's handoff with a pinned clock, across both daylight-saving changes) and `test/rls.int.test.ts` cover
this module.

## Decisions

- [ADR 0007](../adr/0007-postgres-is-the-authority-for-stock-and-money.md): Postgres is the
  authority for stock; holds by conditional update.
- [ADR 0017](../adr/0017-public-event-reads-and-plain-text-descriptions.md): public reads and
  plain-text descriptions.

## Known limits and follow-ups

- Prices: the "from" price rule (cheapest type on sale, else cheapest of all) starts in one SQL
  function, `catalogue.from_price_candidates` (migration 0017), used by browse, its free/paid filter
  and the event page. Its on-sale test, `catalogue.ticket_on_sale`, repeats `sales-window.ts`, which
  still sets each type's `onSale` flag; an integration test keeps the two in step. The api prices the
  candidates with `calculatePricing()` ([pricing](pricing.md)). Free stays free.
- Revalidation is fire-and-forget: a signal lost while the web app is down is not retried, so the
  page is stale until its 60 s cache time ends. An edge purge (Cloudflare) is not wired up yet.
