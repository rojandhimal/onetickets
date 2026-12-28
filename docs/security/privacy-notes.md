# Privacy notes

Owner: Security. Australian Privacy Act 1988 (APPs) and the Notifiable Data Breaches scheme apply.
New personal data fields are listed here with purpose and retention (security checklist).

## Ask the organiser contact form (SEC-13)

| Field / data                         | Purpose                                                          | Retention                                                                                                                                         |
| ------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sender `fromEmail`                   | So the organiser can reply (placed in email Reply-To only)       | Not stored in Postgres. Lives only in the forwarded SES/SMTP message and provider mail logs.                                                      |
| Optional sender `fromName`           | Display name in the forwarded email                              | Same as `fromEmail`: not stored by OneTickets.                                                                                                    |
| Message body                         | Question or note for the organiser                               | Same: forwarded only, not stored.                                                                                                                 |
| Client IP (hashed in rate-limit key) | Abuse / spam rate limits (`ask:ip`, `ask:email`, `ask:global`)   | Opaque SHA-256 keys in `identity.rate_limits`, deleted by hourly cleanup 24 hours after the window starts (SEC-9). Raw IP is never written there. |
| Organiser `contact_email`            | Delivery target; already collected for booking Reply-To (SEC-20) | Unchanged: on the event row, organiser-private, never on public API responses.                                                                    |

**Collection.** The public form is optional. We collect only what is needed to deliver one email.
**Use.** Forward to the organiser's saved contact address. OneTickets is not a party to the reply.
**Disclosure.** The organiser's address is never returned to the browser. The sender's address is
disclosed to that organiser via Reply-To so they can answer.
**Security.** Per-IP, per-sender-email and global send caps; same `202 accepted` body for known and
unknown events; server-side validation and plain-text cleaning; no PII in application logs.

### Decision needed (tegs) — abuse reporting

The board card also names "abuse reporting". Not shipped in this PR. Needs a product decision:

1. Who receives an abuse report — OneTickets staff, the organiser, or both?
2. Is a public "Report this event" control in scope before launch, or a later card?
3. Retention if reports are stored (vs email-only like Ask the organiser).

Until decided, attendees can still reply to booking confirmation mail (organiser in Reply-To only).

## Door offline pack (S3-3 / SEC-27)

| Field / data                                                                                                                   | Purpose                                                                       | Retention                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Door phone IndexedDB: holder name, masked email, ticket reference, ticket ids, check-ins and queued scans                      | Offline check-in and name search at the door                                  | Until the event ends or sign-out, whichever comes first, or when a different user signs in. If the browser is closed at event end, deleted on the next visit. |
| Door phone IndexedDB: id of the staff user who downloaded the pack, event ids and request order                                | Bind uploads to the original user and discard out-of-order responses (SEC-28) | User id until the door data and its count-only notices are gone, or on sign-out. Event ordering records up to seven days, or until sign-out.                  |
| Door phone local storage: counts of check-ins uploaded or deleted by event-end cleanup, with a random notice id and timestamps | Tell door staff about check-ins the organiser may be missing                  | Until dismissed, on sign-out, or after seven days. Shown only on door screens.                                                                                |

## Banner upload rate limits (SEC-15)

| Field / data                       | Purpose                                       | Retention                                                                                                          |
| ---------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| User id (hashed in rate-limit key) | Limit banner uploads per user (`banner:user`) | Opaque SHA-256 keys in `identity.rate_limits`, deleted by hourly cleanup 24 hours after the window starts (SEC-9). |

## Authentication data retention (SEC-9)

| Field / data                                                     | Purpose                   | Retention                                                                  |
| ---------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------- |
| Email and organiser name on magic links; email on attendee links | Sign-in and ticket access | Deleted by the hourly cleanup once the link is used, superseded or expired |
| OAuth state, PKCE verifier, nonce and organiser name             | Google sign-in in flight  | Deleted by the hourly cleanup once used or expired                         |
| Organiser and attendee sessions                                  | Keep the user signed in   | Deleted by the hourly cleanup once revoked, expired or idle for 7 days     |

See [authentication data cleanup](../backend/auth-cleanup.md).
