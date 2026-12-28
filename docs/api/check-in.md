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

Published events must have an end time. For any other event without one, both responses use the
event's start time as its effective end, so door data is not kept indefinitely. If the event is
missing or has neither time, the API returns `endsAt: null`, and the device deletes stored data
without a valid end time.

At `endsAt`, the web app deletes that event's pack and queued scans from IndexedDB in one
transaction. Other events keep their data until their own end. If the phone is online, it tries
once to upload the removed queued scans from memory; no attendee or ticket data is written back to
the device. Scans that can't be uploaded are lost. This follows the threat model: local door data is
wiped at event end.

Whenever cleanup deletes queued scans, including after the browser is reopened, on another page, or
for a legacy pack, the phone keeps a count-only notice in local storage. Each notice has its own
key (`ot_door_sync_notice_v1:<random id>`), and its upload result is stored separately, so concurrent
tabs don't overwrite each other's counts. Notices saved by SEC-27 under `ot_door_sync_notice_v1` have
no owner, so they are removed instead of being shown to another user (SEC-31). The next door screen
shows whether the final upload is in progress, how
many check-ins were uploaded, and how many were deleted without syncing, and tells door staff to
inform the organiser about missing ones. The notice contains no attendee, ticket or event
identifiers. It is deleted when dismissed, on sign-out, when another user signs in, or after seven
days. Where it appears is described under SEC-31 below. If the browser closes during the final upload, check-ins without a recorded result are
shown as missing after 15 seconds.

During the last 15 minutes of an event, the ready screen and scanner warn door staff if check-ins
are still waiting to sync, showing the end time in the event's time zone. The ready screen recounts
when queued scans upload. The ended screens confirm deletion only after checking that this event's
pack and queued scans are gone, and offer a retry if data remains. If another tab stored an extended
end time, the screen follows that extension.

Cleanup runs on a timer on every page, when the page becomes visible or regains focus, when the
connection returns, and whenever door data is read or written. A closed browser can't run cleanup,
so it deletes expired data the next time any OneTickets page opens. If the cleanup module fails to
load, the page retries on visibility, focus, reconnection, navigation, or after a minute. Packs saved
before this change have no end time and are deleted; door staff download a new pack. The API returns
no tickets, check-ins or keys for an event that has ended.

### Shared devices and changed end times (SEC-28)

The pack and live count include `userId`, the signed-in user, and `timeZone`, the event's time zone.
The device stores the downloading user's id with the pack and each queued scan. Every queued upload,
including the final upload at event end, sends that id as `ownerUserId`. The API returns
`409 door_user_changed` without recording the check-in if the session belongs to another user.
Online check-ins from the door screens send the same field. `ownerUserId` is required on both
check-in endpoints (SEC-31); a request without it gets `422` and records nothing.

When the device detects a different signed-in user, on a door screen, on another page, or when
downloading a pack, it deletes the previous user's door data and notices without uploading them.
Packs and scans saved before SEC-28 have no user id; they are deleted as legacy data and are not
uploaded, because their original user can't be verified. If the phone is offline during that
upgrade, unsynced legacy check-ins are lost, and the count-only notice tells door staff about them.
This preserves the SEC-27 rule that data without a verifiable retention limit or owner is removed.

Every sign-out, from the door screen or the organiser header, clears door data, aborts uploads and
tells other tabs. The IndexedDB database (version 2) keeps a shared clearing generation. A download
or offline scan started before a clear can't save data afterwards, even if that tab missed the
broadcast. Offline check-ins are merged into the pack currently stored, preserving a newer download
from another tab.

Every page refreshes the end times of stored packs when it opens, when the user navigates, when the
device reconnects, when the page becomes visible or focused, and once a minute while visible. Pages
on a device without door data make no such request. Each request receives a sequence number shared
across tabs, and a response older than one already applied to that event is ignored.

### Ended sessions, removed access and overlapping updates (SEC-31)

A session ends when it expires (7 days idle or 30 days in total) or is revoked. The phone finds out
the next time it contacts the API. Door requests that fail with `401`, `403` or `404` are checked
before the stored data is kept:

| Response                      | Effect on this device                                                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `401`                         | `/api/me` is checked. If it also returns `401` with `code: "not_signed_in"`, all packs, attendee data and queued scans are deleted |
| `404 not_a_member`            | That organisation's packs, attendee data and queued scans are deleted                                                              |
| Any other `403` or `404`      | `/api/me` is checked. Data for organisations the user can no longer scan for is deleted                                            |
| Network error, `429` or `5xx` | Nothing is deleted, so offline scanning continues                                                                                  |

A `401` page from a proxy or captive portal doesn't have the API's code, so it deletes nothing. A
failure older than a newer successful response is ignored, and a download started before access was
removed can't restore the data. The saved event and door choice is forgotten when the session ends,
or when access to its organisation is removed.

Unsynced check-ins in the deleted data are lost, because the server no longer accepts them from this
session. No ticket tokens, names, emails or individual check-ins are kept. The phone keeps only a
count-only notice with the cause (`event_ended`, `session_ended` or `access_removed`), and existing
notices stay. The staff user's id stays in IndexedDB while a notice exists:

- Signed-in pages (`/door`, `/door/scan`, `/organiser` and `/organiser/setup`) show and dismiss
  notices only after confirming that the stored id is the signed-in user's. If someone else signs in,
  their sign-in deletes the notices before anything is shown.
- The signed-out door screen and `/signin` can't know who is looking. After a session has ended they
  show the number of missing check-ins only, with no event, organisation or personal details, and no
  way to dismiss it. The original user still sees the notice after signing in.

An ended session shows "You've been signed out" with a "Sign in again" link. Lost access shows "You
no longer have access". A sign-out or user change in another tab shows "Door data cleared".

The scanner uploads its queue when it opens and when the phone reconnects. If check-ins remain, it
tries again after 2, 4, 8 and 16 seconds, then every 30 seconds while online. One upload runs at a
time across tabs (where the browser supports Web Locks), each request stops after 15 seconds, and
repeats use the same `clientCheckInId`, which the API records once.

Downloads and end-time updates are ordered separately. If a newer end-time response arrives while a
pack is downloading, the device saves the downloaded tickets and check-ins with the newer end time.
A download is discarded only if a newer download was stored, access was removed or the device was
cleared. The ready screen reports success only for the pack that is stored. The API sends an empty pack
once an event has ended. If the event was extended while that response was in flight, the device
downloads once more and keeps the stored pack if that fails.

If a new end time can't be saved, the retry keeps its original request number, so it can't
overwrite an extension that another tab stored later.

Before a sign-out from the door screens or the organiser header deletes unsynced check-ins, a dialog
shows how many there are and offers to stay signed in. Only the scanner uploads check-ins, so the
dialog links to the scanner for the event with the most waiting.

## Web UI

With `FEATURE_DOOR_CHECK_IN=true` on the web app (and `FEATURE_MEMBER_INVITES` + `FEATURE_CHECK_IN`
on the api for the full path):

- `/invite#token=` — preview and accept staff invites
- `/door` — event and door pick
- `/door/scan` — online token paste / scan results; live `{n} of {m} checked in`
- `/organiser/events/:id/check-in` — live count, doors list, owner/admin invite form

See [docs/web/navigation.md](../web/navigation.md).
