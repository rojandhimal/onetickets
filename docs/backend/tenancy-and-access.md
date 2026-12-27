# Tenancy and access control

Two layers stop one organisation from seeing another's data. Either one alone would be enough;
both must be bypassed for a leak.

## 1. The access guard (application)

`AccessGuard` (`apps/api/src/modules/identity/access.ts`) runs on every route and refuses any
route without one of these decorators:

- `@Public()`: anyone.
- `@SignedIn()`: any signed-in user.
- `@OrganisationAccess(permission?)`: a member of the route's `:organisationId`, with the
  permission if one is named. Permissions in `MFA_REQUIRED` also need an MFA-verified session.

## 2. Row-level security (database)

- The api connects as a login granted `ot_app`, never as the owner or a superuser. Background jobs
  use a login granted `ot_worker`.
- Every table in a module schema has `ENABLE` and `FORCE ROW LEVEL SECURITY`, plus an `ot_app`
  policy keyed to `current_setting('app.organisation_id')` or `app.user_id`.
- `UnitOfWork.run({ organisationId, userId }, work)` opens a transaction and sets both with
  `set_config(..., true)`, so they end with the transaction and cannot leak between pooled
  connections.
- Grants are least privilege: no `DELETE` until a feature needs one; the audit log is insert-only.
- Public data is opened by a policy, not by skipping the tenant. `catalogue.events` and
  `catalogue.ticket_types` have a second `ot_app` select policy for published events, which the
  public event page and browse read with no organisation set. Drafts stay inside their
  organisation. The organiser's name reaches the public page through
  `catalogue.organiser_name()`, which returns only the name, and only for organisations with a
  published event. The function is owned by `ot_public_reader`, a role nobody can log in as, with
  column grants on `organisations (id, name)` and `events (organisation_id, status)` and read
  policies scoped to that role alone.

## Member invites (SEC-7)

`identity.member_invites` is organisation-scoped for create/list/cancel. Peek and accept look up
the invite by token hash through `identity.lookup_member_invite` (SECURITY DEFINER, pinned
`search_path`) because the invitee has no organisation context yet; the api then sets
`app.organisation_id` and inserts the membership under normal tenant RLS. Tokens are stored
hashed; cancel is a soft `cancelled_at` update (no `DELETE` grant). Behind
`FEATURE_MEMBER_INVITES`.

## Authentication data cleanup (SEC-9)

The API calls `identity.cleanup_expired_auth_data` (SECURITY DEFINER, pinned `search_path`) every
hour. It deletes only spent or expired sign-in data and returns counts; `ot_app` still cannot
delete credentials or sessions directly. See [auth-cleanup.md](auth-cleanup.md).

## Adding a table

1. Create it in a new migration in `apps/api/migrations`, in the module's schema.
2. `alter table ... enable row level security; alter table ... force row level security;`
3. Add an `ot_app` policy scoped to the organisation (or user), and an `ot_worker` one if jobs
   need it.
4. Grant only the verbs the feature uses.

`apps/api/test/rls.int.test.ts` fails CI if any module table lacks RLS, `FORCE` or an `ot_app`
policy, so step 2 or 3 cannot be forgotten.

## Backfills in migrations

Migrations run as the owner, which `FORCE` fences like any other role, in CI, locally and on RDS.
An `UPDATE` or `DELETE` on an existing table therefore matches no rows, without an error, unless
a policy lets the owner in. Before the backfill, add a policy such as
`create policy backfill on <table> to current_user using (true) with check (true)`, and drop it
after the backfill in the same migration. Add a test that checks the backfilled rows.
