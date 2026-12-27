# Check-in API

Module: `apps/api/src/modules/check-in`. Contracts: `packages/shared/src/api/check-in.ts`.

| Method and path                                                                     | Access          | Body                        | Success                   |
| ----------------------------------------------------------------------------------- | --------------- | --------------------------- | ------------------------- |
| `GET /organisations/:id/door/events`                                                | `scanTickets`   | none                        | 200 `DoorEventListDto`    |
| `GET /organisations/:id/events/:eventId/check-ins`                                  | `scanTickets`   | none                        | 200 `CheckInCountDto`     |
| `GET /organisations/:id/events/:eventId/check-ins/guests?q=`                        | `scanTickets`   | none                        | 200 `CheckInGuestListDto` |
| `GET /organisations/:id/events/:eventId/check-ins/pack`                             | `scanTickets`   | none                        | 200 `OfflinePackDto`      |
| `POST /organisations/:id/events/:eventId/check-ins`                                 | `scanTickets`   | `{ token, doorName, … }`    | 200 `CheckInScanDto`      |
| `POST /organisations/:id/events/:eventId/check-ins/by-name`                         | `scanTickets`   | `{ ticketId, doorName, … }` | 200 `CheckInScanDto`      |
| `POST /organisations/:id/events/:eventId/check-ins/conflicts/:ticketId/acknowledge` | `manageMembers` | none                        | 204 (S3-6; Backend TBD)   |

## Feature flag (`FEATURE_CHECK_IN`)

Set `FEATURE_CHECK_IN=true` on the api to open the door check-in surface. Behaviour when unset
(or any value other than `true`):

| Route                          | When flag off                                                         |
| ------------------------------ | --------------------------------------------------------------------- |
| `POST …/check-ins`             | 200 `{ result: "invalid", reason: "feature_off" }` (no admit)         |
| `POST …/check-ins/by-name`     | 200 `{ result: "invalid", reason: "feature_off" }` (no admit)         |
| `GET …/check-ins/pack`         | 404 `not_found` (same unfinished-surface pattern as invites/attendee) |
| `GET …/check-ins/guests`       | 404 `not_found`                                                       |
| `GET …/check-ins` (live count) | not gated yet (non-blocking follow-up from #104)                      |
| `GET …/door/events`            | not gated                                                             |

## Door event list (S3-1)

Published events for the organisation that have not ended yet, soonest first. Drafts never
appear. Used by `/door` pick. Venue is a label only (`Suburb · Name` or `Online`).

## Live count (S3-5)

`GET …/check-ins` returns `checkedIn`, `issued`, `lastAt`, plus:

- `doors[]` — per-door admitted count, staff emails who scanned, `presence` (`active` if a scan
  landed in the last two minutes, else `idle`), and `pendingSync` (0 until offline S3-3)
- `conflicts[]` — double-admits after offline sync (empty while only online check-in is live)

The door scanner header and the organiser Check-in tab poll this every 10 seconds.

## Conflict acknowledge (S3-6) — Backend note

Shared contract: `acknowledgeCheckInConflictParams` in `packages/shared/src/api/check-in.ts`.

Organiser **Mark as checked** on the marigold conflict card is an acknowledgement only (does not
undo either check-in). The web app calls:

`POST …/check-ins/conflicts/:ticketId/acknowledge` → **204**

Until Backend ships that route (and a conflicts store that `GET …/check-ins` can filter), Nest
returns 404 and the web app dismisses the card **locally** for the signed-in user on that device
(`sessionStorage`, cleared with the tab). Multi-device / durable clear needs Backend to:

1. Persist double-admit conflicts (today `check_ins` stays one row per ticket).
2. Implement the acknowledge route (`manageMembers`) and omit acknowledged tickets from
   `conflicts[]`.

## Name search (S3-4 / SEC-26)

`GET …/check-ins/guests?q=` matches holder name or stub `ref` (min 2 characters, max 100;
`CHECK_IN_GUESTS_Q_MAX`). Over-long `q` is rejected by Zod (`422`); the service also returns an
empty list if length is outside 2…100. `%`, `_` and `\` in `q` are escaped before the ILIKE
pattern so they are literal characters, not wildcards. Emails are masked (`j•••@example.com`).
`POST …/by-name` records a check-in with `source=name_search` and returns the same admit /
already_in / invalid result as a QR scan. Offline search can also use the downloaded pack (S3-3).

## Offline pack (S3-3 / SEC-26)

`GET …/check-ins/pack` returns signing public keys, tickets (incl. signatures / revoked), guest
names with masked emails, and existing check-ins. Each successful download writes an organisation
audit event `check_in.pack_downloaded` with `detail.eventId` only (actor user id and organisation
id sit on the audit row; no emails or other PII). The web door app stores the pack in IndexedDB,
verifies QR tokens offline, queues admits with `clientCheckInId`, and syncs when back online.

## Event-end cleanup (SEC-27)

The pack includes `endsAt`, the event's end time. The live count (`GET …/check-ins`) also returns
the current `endsAt` and `serverTime`, so an online scanner follows a change the organiser makes to
the event. The device records the difference between the server clock and its own clock.

At `endsAt`, the web app deletes that event's pack and queued scans from IndexedDB in one
transaction. Other events keep their data until their own end. If the phone is online, it tries
once to upload the removed queued scans from memory; no attendee or ticket data is written back to
the device. Scans that can't be uploaded are lost. This follows the threat model: local door data is
wiped at event end.

Whenever cleanup deletes queued scans, including after the browser is reopened, on another page, or
for a legacy pack, the phone keeps a count-only notice in local storage
(`ot_door_sync_notice_v1`). The next door screen shows whether the final upload is in progress, how
many check-ins were uploaded, and how many were deleted without syncing, and tells door staff to
inform the organiser about missing ones. The notice contains no attendee, ticket or event
identifiers and is never shown on public pages. It is deleted when dismissed, on sign-out, or after
seven days. If the browser closes during the final upload, check-ins without a recorded result are
shown as missing after 15 seconds.

During the last 15 minutes of an event, the ready screen and scanner warn door staff if check-ins
are still waiting to sync. The ended screens confirm deletion only after the deletion transaction
succeeds, and offer a retry if it fails.

Cleanup runs on a timer on every page, when the page becomes visible or regains focus, when the
connection returns, and whenever door data is read or written. A closed browser can't run cleanup,
so it deletes expired data the next time any OneTickets page opens. Packs saved before this change
have no end time and are deleted; door staff download a new pack. The API returns no tickets,
check-ins or keys for an event that has ended. Sign-out on the door screen still deletes all door
data, and a download that finishes after sign-out is discarded.

## Web UI

With `FEATURE_DOOR_CHECK_IN=true` on the web app (and `FEATURE_MEMBER_INVITES` + `FEATURE_CHECK_IN`
on the api for the full path):

- `/invite#token=` — preview and accept staff invites
- `/door` — event and door pick
- `/door/scan` — online token paste / scan results; live `{n} of {m} checked in`
- `/organiser/events/:id/check-in` — live count, doors list, owner/admin invite form

See [docs/web/navigation.md](../web/navigation.md).
