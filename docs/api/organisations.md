# Organisations and members API

Module: `apps/api/src/modules/identity`. Contracts: `packages/shared/src/api/organisations.ts`.

Every error body is `ApiErrorBody`: `{ statusCode, code, message, field? }`. Switch on `code`, not
on the message.

| Method and path                               | Access                      | Body                        | Success                                     |
| --------------------------------------------- | --------------------------- | --------------------------- | ------------------------------------------- |
| `GET /me/organisations`                       | signed in                   | none                        | 200 `OrganisationDto[]`                     |
| `POST /organisations`                         | signed in                   | `{ name }` (1 to 120 chars) | 201 `OrganisationDto`                       |
| `GET /organisations/:id/members`              | member with `manageMembers` | none                        | 200 `OrganisationMemberDto[]`               |
| `POST /organisations/:id/members`             | member with `manageMembers` | `{ email, role }`           | 201 active member or pending invite         |
| `DELETE /organisations/:id/invites/:inviteId` | member with `manageMembers` | none                        | 204                                         |
| `POST /invites/preview`                       | public                      | `{ token }`                 | 200 `InvitePreviewDto` (+ `invitedByEmail`) |
| `POST /invites/accept`                        | signed in                   | `{ token }`                 | 200 `MemberDto` (`status: active`)          |

The caller becomes the owner of an organisation they create. The name is shown publicly as the
organiser (event pages and link previews), so it is stored as one line of plain text, like event
names (SEC-3): tags, comments, control and invisible characters are removed and line breaks become
spaces. A name that is only markup is refused with 422 on `name`. Migration 0007 cleaned the names
stored before this; one that was only markup became "Unnamed organisation".

## Pending invites (SEC-7)

With `FEATURE_MEMBER_INVITES=true`, `POST /organisations/:id/members` creates a **pending invite**
only (no `identity.users` / `identity.memberships` row). The api emails
`WEB_URL/invite#token=…` (7-day, single-use, stored hashed), rate-limited per email, per IP and
against the shared sign-in hourly mail cap. `GET /members` returns active members
(`status: "active"`) and live invites (`status: "invited"`). The invitee previews with
`POST /invites/preview`, signs in with the invited email, then `POST /invites/accept`. Only then
does `ensure_user` + membership run. Resending to the same email rotates the token and expiry.
Cancel soft-sets `cancelled_at` (no `DELETE` grant). Preview/accept/cancel return 404 `not_found`
while the flag is off.

With the flag off, `POST /members` still inserts a membership immediately (legacy path). Test seed
helpers may still insert memberships directly in SQL.

## Errors

| Status | `code`                                                                   | When                                                                                   |
| ------ | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| 401    | `not_signed_in`                                                          | No valid session                                                                       |
| 404    | `not_a_member`                                                           | The organisation does not exist **or** the caller is not a member (deliberately alike) |
| 404    | `invite_not_found`                                                       | Cancel targeted a missing, used or already-cancelled invite                            |
| 404    | `not_found`                                                              | Invite routes while `FEATURE_MEMBER_INVITES` is off                                    |
| 403    | `forbidden`                                                              | The caller's role lacks the permission, or may not grant that role                     |
| 403    | `mfa_required`                                                           | The action needs a recent second-factor check (see below)                              |
| 403    | `invite_email_mismatch`                                                  | Accept session email is not the invited address                                        |
| 409    | `already_a_member`                                                       | The email is already a member                                                          |
| 410    | `invite_invalid` / `invite_used` / `invite_expired` / `invite_cancelled` | Preview or accept of a dead invite                                                     |
| 422    | `invalid_request`                                                        | The body failed validation; `field` names the first bad field                          |
| 403    | `no_access_policy`                                                       | A route forgot its access decorator (a bug; it fails closed)                           |
| 429    | `rate_limited`                                                           | Invite create/preview/accept hit a rate limit                                          |
| 503    | `invite_mail_unavailable`                                                | The mail transport failed after the invite row was written                             |

## Roles and permissions

The map lives in `packages/shared/src/roles.ts` and the web app uses the same one, so the UI and
the api cannot disagree.

| Permission      | owner | admin | finance | door_staff | Needs MFA |
| --------------- | ----- | ----- | ------- | ---------- | --------- |
| `viewMoney`     | yes   | yes   | yes     |            |           |
| `managePayouts` | yes   |       | yes     |            | yes       |
| `manageMembers` | yes   | yes   |         |            |           |
| `exportData`    | yes   | yes   | yes     |            | yes       |
| `manageEvents`  | yes   | yes   |         |            |           |
| `scanTickets`   | yes   | yes   | yes     | yes        |           |

Browser entry points for each role are in [docs/web/navigation.md](../web/navigation.md). Door
staff invite and pick screens (S3-1) live under `/invite` and `/door` when `FEATURE_DOOR_CHECK_IN`
is on.

Only an owner may grant `owner` or `finance`, and only with a recent MFA check. Admins can add
`admin` and `door_staff`. Every membership change is written to the insert-only audit log.
