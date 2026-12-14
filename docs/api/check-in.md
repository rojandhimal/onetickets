# Check-in API

Module: `apps/api/src/modules/check-in`. Contracts: `packages/shared/src/api/check-in.ts`.

| Method and path                                              | Access        | Body                        | Success                   |
| ------------------------------------------------------------ | ------------- | --------------------------- | ------------------------- |
| `GET /organisations/:id/door/events`                         | `scanTickets` | none                        | 200 `DoorEventListDto`    |
| `GET /organisations/:id/events/:eventId/check-ins`           | `scanTickets` | none                        | 200 `CheckInCountDto`     |
| `GET /organisations/:id/events/:eventId/check-ins/guests?q=` | `scanTickets` | none                        | 200 `CheckInGuestListDto` |
| `GET /organisations/:id/events/:eventId/check-ins/pack`      | `scanTickets` | none                        | 200 `OfflinePackDto`      |
| `POST /organisations/:id/events/:eventId/check-ins`          | `scanTickets` | `{ token, doorName, … }`    | 200 `CheckInScanDto`      |
| `POST /organisations/:id/events/:eventId/check-ins/by-name`  | `scanTickets` | `{ ticketId, doorName, … }` | 200 `CheckInScanDto`      |

`POST` check-in is behind `FEATURE_CHECK_IN=true`. Off returns `invalid` / `feature_off`.

## Door event list (S3-1)

Published events for the organisation that have not ended yet, soonest first. Drafts never
appear. Used by `/door` pick. Venue is a label only (`Suburb · Name` or `Online`).

## Live count (S3-5)

`GET …/check-ins` returns `checkedIn`, `issued`, `lastAt`, plus:

- `doors[]` — per-door admitted count, staff emails who scanned, `presence` (`active` if a scan
  landed in the last two minutes, else `idle`), and `pendingSync` (0 until offline S3-3)
- `conflicts[]` — double-admits after offline sync (empty while only online check-in is live)

The door scanner header and the organiser Check-in tab poll this every 10 seconds.

## Name search (S3-4)

`GET …/check-ins/guests?q=` matches holder name or stub `ref` (min 2 characters). Emails are
masked (`j•••@example.com`). `POST …/by-name` records a check-in with `source=name_search` and
returns the same admit / already_in / invalid result as a QR scan. Offline search can also use
the downloaded pack (S3-3).

## Offline pack (S3-3)

`GET …/check-ins/pack` returns signing public keys, tickets (incl. signatures / revoked), guest
names with masked emails, and existing check-ins. The web door app stores the pack in IndexedDB,
verifies QR tokens offline, queues admits with `clientCheckInId`, and syncs when back online.

## Web UI

With `FEATURE_DOOR_CHECK_IN=true` on the web app (and `FEATURE_MEMBER_INVITES` + `FEATURE_CHECK_IN`
on the api for the full path):

- `/invite#token=` — preview and accept staff invites
- `/door` — event and door pick
- `/door/scan` — online token paste / scan results; live `{n} of {m} checked in`
- `/organiser/events/:id/check-in` — live count, doors list, owner/admin invite form

See [docs/web/navigation.md](../web/navigation.md).
