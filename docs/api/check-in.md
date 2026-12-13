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

## Web UI

With `FEATURE_DOOR_CHECK_IN=true` on the web app (and `FEATURE_MEMBER_INVITES` + `FEATURE_CHECK_IN`
on the api for the full path):

- `/invite#token=` — preview and accept staff invites
- `/door` — event and door pick
- `/door/scan` — online token paste / scan results
- `/organiser/events/:id/check-in` — owner/admin invite form

See [docs/web/navigation.md](../web/navigation.md).
