# Check-in API

Module: `apps/api/src/modules/check-in`. Contracts: `packages/shared/src/api/check-in.ts`.

| Method and path                                     | Access        | Body                     | Success                |
| --------------------------------------------------- | ------------- | ------------------------ | ---------------------- |
| `GET /organisations/:id/door/events`                | `scanTickets` | none                     | 200 `DoorEventListDto` |
| `GET /organisations/:id/events/:eventId/check-ins`  | `scanTickets` | none                     | 200 `CheckInCountDto`  |
| `POST /organisations/:id/events/:eventId/check-ins` | `scanTickets` | `{ token, doorName, … }` | 200 `CheckInScanDto`   |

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

## Web UI

With `FEATURE_DOOR_CHECK_IN=true` on the web app (and `FEATURE_MEMBER_INVITES` + `FEATURE_CHECK_IN`
on the api for the full path):

- `/invite#token=` — preview and accept staff invites
- `/door` — event and door pick
- `/door/scan` — online token paste / scan results; live `{n} of {m} checked in`
- `/organiser/events/:id/check-in` — live count, doors list, owner/admin invite form

See [docs/web/navigation.md](../web/navigation.md).
