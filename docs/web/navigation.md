# Frontend navigation by role

How to reach each surface in the browser, and what is missing. Use this when checking the product
as a guest, attendee, organiser owner/admin, finance, or door staff. Ports assume the local stack
from [local development](../local-development.md).

There is **no shared site-wide nav**. Each screen draws its own header. Organiser membership roles
live in `packages/shared/src/roles.ts`; the web app and api share that map.

## Quick map

| Who                       | Entry URL                                         | How you get a session                          | Lands on                                                    |
| ------------------------- | ------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------- |
| Guest (public)            | http://localhost:3000/                            | none                                           | Browse                                                      |
| Attendee                  | http://localhost:3000/my-tickets                  | email magic link → `/my-tickets/verify#token=` | My tickets (Upcoming / Past)                                |
| Ticket holder (one order) | `/tickets/{orderId}#key=…` from checkout or email | order key in the fragment                      | Ticket stubs / QR                                           |
| Organiser owner / admin   | http://localhost:3000/signin or `/signup`         | magic link → `/auth/verify#token=`             | `/organiser` (or `/organiser/setup` if new)                 |
| Finance                   | same `/signin` after an owner adds them           | same organiser cookie                          | `/organiser` (no create-event; money screens not built yet) |
| Door staff                | `/invite#token=` then `/signin`, or seeded member | same organiser cookie                          | `/door` when `FEATURE_DOOR_CHECK_IN=true`                   |
| Door scanner app          | http://localhost:3002                             | —                                              | Points to web `/door` (session is on the web origin)        |
| Platform admin            | —                                                 | —                                              | Not built (Sprint 7 design)                                 |

Test emails never leave your machine: open [Mailpit](http://localhost:8025).

## Feature flags you need locally

Unset means **off** (404 or “coming soon”). Set these in `apps/web/.env.local` (and matching api
env where noted) when you want the full guest → ticket journey:

| Flag                            | App              | Turns on                                            |
| ------------------------------- | ---------------- | --------------------------------------------------- |
| `FEATURE_EVENT_WIZARD=true`     | web              | Create-event wizard and event lists on `/organiser` |
| `FEATURE_BOOKING=true`          | web              | “Get tickets” → `/e/{slug}/tickets`                 |
| `FEATURE_TICKETS=true`          | web              | `/tickets/{orderId}` confirmation and QR screen     |
| `FEATURE_ATTENDEE_TICKETS=true` | web **and** api  | `/my-tickets` portal and attendee magic links       |
| `FEATURE_DOOR_CHECK_IN=true`    | web              | `/invite`, `/door`, organiser Check-in invite       |
| `FEATURE_MEMBER_INVITES=true`   | api (+ web hint) | Pending invites that must be accepted (SEC-7)       |
| `FEATURE_CHECK_IN=true`         | api              | Check-in APIs: scan, pack, guests, by-name, count   |

Compose forwards these from a root `.env` when set. Or run web/api from source with `.env.local` /
`apps/api/.env`.

## Guest

1. Open `/`. City picker and When / Price chips filter the public list.
2. Open an event card → `/e/{slug}`.
3. With booking on, **Get tickets** → `/e/{slug}/tickets` → after submit,
   `/tickets/{orderId}#key=…`.
4. From the public header: **Organiser sign in** → `/signin`, and **My tickets** when the
   attendee flag is on.

There is still no public link to legal pages (`/legal/organiser-terms`, `/legal/privacy` are linked
from sign-up but have no pages yet).

## Attendee

Attendee auth is a **separate cookie** from organiser sign-in (`ot_attendee` locally). An organiser
session cannot open My tickets as an attendee, and the reverse is also true
([attendee access](../backend/attendee-access.md)).

1. Turn on `FEATURE_ATTENDEE_TICKETS` on web and api, restart both.
2. Open `/my-tickets` (also linked from browse when the flag is on).
3. Enter the buyer email → Mailpit → open `/my-tickets/verify#token=…` → `/my-tickets`.
4. **Show QR** opens `/tickets/{orderId}`. Prefer the confirmation email link that includes
   `#key=…` if the stub fails to load; the keyed link is the supported path for offline QR.

## Organiser owner and admin

1. `/signup` or `/signin` with an `example.test` address (for example `owner@example.test`).
2. Mailpit → **Your OneTickets sign-in link** → `/auth/verify#token=…` → `/organiser`.
3. First visit: `/organiser/setup` to name the organisation (caller becomes **owner**).
4. With the wizard on: templates → `/organiser/events/new?template=…` → steps
   `basics` / `tickets` / `details` / `review` → publish → public `/e/{slug}`.
5. Header: **View site** → `/`, **Sign out** → `/signin`.

**Admin** is the same home and wizard. With door check-in on, live event cards open **Check-in** to
invite staff. You can also use `POST /api/organisations/:id/members` — see
[seeding roles](#seed-local-roles).

## Finance

Same sign-in as organisers. Role is `finance`.

- May later see money, payouts and exports (`viewMoney`, `managePayouts`, `exportData`). Those
  screens are not built (Sprints 4–7).
- Cannot create events. The organiser home says so; wizard URLs return 404.
- Can scan tickets when door check-in is on (`/door`).

## Door staff

Same organiser cookie, role `door_staff`. Sprint 3 check-in is shipped on `main`
([QA acceptance](../../project/qa/sprint-3-acceptance.md)). Design: invite → pick → ready → scan
([handoff-s3](../../project/design/handoff-s3.md)). They must not see organiser nav, sales or money.

With flags on (`FEATURE_DOOR_CHECK_IN`, api `FEATURE_MEMBER_INVITES`, api `FEATURE_CHECK_IN`):

1. Owner/admin opens a live event → **Check-in** → invites by email (default Door staff); the same
   tab shows live count, doors and conflicts. Each conflict row has **Mark as checked** (S3-6);
   dismiss is local until Backend persists acknowledgements — see [check-in API](../api/check-in.md).
2. Invitee opens `/invite#token=` from Mailpit → Accept (or Email me a sign-in link first).
3. Lands on `/door`: pick event + door name → download the offline pack on the ready screen →
   **Start scanning** → `/door/scan` (QR admit, name search, Online/Offline badge, sync on reconnect).
4. Signing in as door staff from `/signin` also redirects `/organiser` → `/door`.

When the event ends, the door screens stop scanning that event and delete its offline pack and
queued scans from the phone. The ready screen and scanner then show the ended state and move focus
to its heading. If queued check-ins were deleted, the next door screen shows a dismissible count of
uploaded and missing check-ins. See
[event-end cleanup](../api/check-in.md#event-end-cleanup-sec-27).

Local and CI door e2e use the paste/token path. Continuous camera scan on a real phone is a staging
demo, not asserted in CI.

## Platform admin

OneTickets staff console is designed for Sprint 7 (`project/design/handoff-s7.md`). There is no
`/admin` route.

## Seed local roles

With the api and Mailpit running, from the repo root:

```sh
node scripts/seed-dev-roles.mjs
```

That script:

1. Signs up `owner@example.test` (or reuses them), creates org **Dev Venue** if needed.
2. Adds `admin@example.test`, `finance@example.test`, and `door@example.test` as members.
3. Prints each address and tells you to open Mailpit for a fresh sign-in link.

Then open http://localhost:3000/signin, enter that address, and use the link in Mailpit. Sign out
before switching persona (organiser cookie is one session at a time in the browser).

To add a role by hand as a signed-in owner (browser cookie on localhost:3000):

```sh
# Replace ORG_ID after GET /api/me in the browser Network tab, or from the seed script output.
curl -sS -X POST "http://localhost:3000/api/organisations/ORG_ID/members" \
  -H 'content-type: application/json' \
  --cookie 'ot_session=…' \
  -d '{"email":"door@example.test","role":"door_staff"}'
```

Granting `finance` or `owner` needs a recent MFA check on the granter; prefer the seed script’s
owner path for local finance members, or complete MFA first.

## Route inventory (web)

| Path                                 | Flag / gate                               | Audience                                                            |
| ------------------------------------ | ----------------------------------------- | ------------------------------------------------------------------- |
| `/`                                  | —                                         | Guest                                                               |
| `/e/{slug}`                          | —                                         | Guest                                                               |
| `/e/{slug}/tickets`                  | `FEATURE_BOOKING`                         | Guest                                                               |
| `/tickets/{orderId}`                 | `FEATURE_TICKETS`                         | Ticket holder                                                       |
| `/my-tickets`, `/my-tickets/verify`  | `FEATURE_ATTENDEE_TICKETS`                | Attendee                                                            |
| `/signup`, `/signin`, `/auth/verify` | —                                         | Organiser (any role after invite)                                   |
| `/organiser/setup`                   | signed in, no org                         | New organiser                                                       |
| `/organiser`                         | signed in + org                           | Owner, admin, finance (door staff redirect to `/door` when flag on) |
| `/organiser/events/new…`             | wizard + `manageEvents`                   | Owner, admin                                                        |
| `/organiser/events/:id/check-in`     | `FEATURE_DOOR_CHECK_IN` + `manageMembers` | Live count + doors (S3-5); owner/admin invite tab                   |
| `/invite`                            | `FEATURE_DOOR_CHECK_IN`                   | Invitee (SEC-7 token in fragment)                                   |
| `/door`, `/door/scan`                | `FEATURE_DOOR_CHECK_IN` + `scanTickets`   | Door staff / scanning roles (online + offline pack)                 |
| Scanner `:3002`                      | separate app                              | Redirects to web `/door`                                            |

## Related docs

- [Web app README](README.md) — pages, wizard, browse, ticket screen
- [My tickets](my-tickets.md) — attendee portal detail
- [Check-in API](../api/check-in.md) — scan, pack, guests, count
- [Organisations API](../api/organisations.md) — roles and `POST …/members`
- [Auth API](../api/auth.md) — magic link and cookies
- [Sprint 3 acceptance](../../project/qa/sprint-3-acceptance.md) — QA sign-off for door check-in
- [Sprint 3 design](../../project/design/handoff-s3.md) — door staff screens
