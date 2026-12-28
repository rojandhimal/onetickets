# Expired authentication data cleanup (SEC-9)

`AuthCleanupService` in `apps/api/src/modules/identity/auth-cleanup.service.ts` runs one minute
after the API starts and then every hour. It needs no configuration and is not scheduled
automatically in tests.

| Table                                             | Deleted when                                          |
| ------------------------------------------------- | ----------------------------------------------------- |
| `identity.magic_links`, `identity.attendee_links` | Used, superseded or expired                           |
| `identity.oauth_states`                           | Used or expired                                       |
| `identity.sessions`, `identity.attendee_sessions` | Revoked, past the absolute expiry, or idle for 7 days |
| `identity.rate_limits`                            | The window started 24 hours ago or earlier            |

Active links, OAuth states and sessions remain. The longest rate-limit window is currently one
hour, and a rolling limit reads only the current and previous windows. `RateLimiter` refuses
windows longer than 12 hours so cleanup cannot reset an active limit.

Each database call deletes at most 1,000 rows from each table, in its own transaction, and one run
makes at most 50 calls. Rows locked by a sign-in request are skipped until a later run. A
transaction-level advisory lock lets only one API instance clean at a time. A failed run is retried
at the next hourly run. Logs contain only counts.

## Database access

Migration `0018_expired_auth_cleanup.sql` adds `identity.cleanup_expired_auth_data(integer)`.
It is `SECURITY DEFINER` with a pinned `search_path`, because the API's `ot_app` role has no
`DELETE` permission on credentials or sessions and no worker login is provisioned. The function
returns only counts. Its owner policies under `FORCE ROW LEVEL SECURITY` expose only rows eligible
for deletion. `PUBLIC` cannot execute it; `ot_app` and `ot_worker` can.

The audit log remains insert-only. This job does not delete audit events; removing audit events
older than one year is still a separate database job.

## Tests

- `apps/api/src/modules/identity/auth-cleanup.service.test.ts`: scheduling, batching, shutdown and
  errors.
- `apps/api/test/auth-cleanup.int.test.ts`: deletion and retention against Postgres as the app
  role, locking and permissions.
