# Sprint 3 acceptance: check in at the door

QA, 14 Dec 2026. Checked from `main` at `feca210` with all Sprint 3 stories merged: S3-1 (#110), S3-2 (#104), S3-3 (#114), S3-4 (#114), S3-5 (#111), plus state sync (#115). Check-by-check criteria from [sprint-3-checklist.md](sprint-3-checklist.md). Design handoff [handoff-s3.md](/project/design/handoff-s3.md).

## Verdict

**Accepted on 14 Dec 2026.** All 5 stories in Sprint 3 meet their acceptance criteria and Definition of Done on `main`. Door staff can be invited, sign in via magic link, pick event and door, download an offline pack, scan or name-search guests online and offline, sync queued admits, and see live counts on the door header and organiser Check-in tab. INV-6 (one active check-in per ticket) holds under sequential and concurrent scans. Feature flags gate the surface (`FEATURE_CHECK_IN`, `FEATURE_DOOR_CHECK_IN`, `FEATURE_MEMBER_INVITES`). axe passes on door flows at 375 px and 1280 px. Pre-existing staging deferrals (AWS deploy, VoiceOver on device, full camera continuous-scan on real phones) carry forward.

---

## Evidence on `main` (`feca210`)

### Local CI-equivalent

| Check                               | Result                                                                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `format:check`                      | Pass                                                                                                                                                                     |
| `lint` + boundaries + `state check` | Pass (170 nodes valid)                                                                                                                                                   |
| `typecheck`                         | Pass (shared, api, web, scanner, e2e)                                                                                                                                    |
| `pnpm test`                         | Pass — shared 43, api 92, web 275, scripts 16                                                                                                                            |
| Integration                         | `check-in.int.test.ts` **5/5** pass. Full suite 194/195; one Mailpit SMTP order test failed while Mailpit was down, then **passed** after `docker compose up -d mailpit` |
| CI on main                          | Push CI for #115 at `feca210` **success**                                                                                                                                |

### Door e2e (`e2e/tests/door.spec.ts`)

- Mobile 375 px: **4/4** pass (pick accessible, publish→pick→ready→scan, invite page, owner invite→door staff on `/door`)
- Desktop 1280 px: **4/4** pass (same; axe via `expectAccessible`)

### Focused units

- `apps/web/src/lib/offline-pack.test.ts`: **3/3** (search, already_in, admit offline)
- `apps/api/src/modules/check-in/check-ins.service.test.ts`: **6/6** (search short-circuit, feature_off, count doors, scan invalid/wrong_event)

---

## Integrated journey pass

### 1. S3-1 Door staff sign-in (#110)

- Organiser Check-in invite → "Invite sent to …" → `/invite#token=` → magic link → `/door` (e2e).
- Pick published upcoming events only; door chips; ready shows door name; Start scanning → `/door/scan` with live count copy (e2e).
- Door staff redirected off organiser money surfaces when flag on (unit + product path). Anonymous/non-member blocked on check-in APIs (integration).

### 2. S3-2 Scan a QR code (#104)

- Admit then already_in; concurrent first scans → one admit + one already_in; `checkedIn === 1` (INV-6 integration).
- Wrong event → `invalid` / `wrong_event`; malformed → not a ticket (integration + unit).
- Result UI: full-screen `role="alert"`, Admit 1 / Already in / Not valid, icons, 1.5 s auto-dismiss for admit, focus to Scan next guest for amber/red; sound and vibration helpers match handoff timings (`ScanClient`).

### 3. S3-3 Offline mode (#114)

- Ready checklist + progress + Wi‑Fi hint; pack download; Start scanning when guests/revoked/check-ins ready (e2e + code). If signing keys are absent, online-only status hint remains (pragmatic vs strict “all four” — offline QR needs the key).
- Online/Offline badge with `{n} to sync` text (not colour-only). Offline verify + IndexedDB queue; sync banner with conflict copy for organiser (`ScanClient` flush). Pack API documented in `docs/api/check-in.md`.

### 4. S3-4 Name search (#114)

- Find guest by name online (API) and offline (pack). Masked emails; Check in / In badge; revoked skipped offline (unit). By-name admit shares scan result path and can queue offline.

### 5. S3-5 Live check-in count (#111)

- Door header `{n} of {m} checked in` with `aria-live="polite"`, 10 s poll (e2e text + code).
- Organiser Check-in: big count, progress, last at, doors list with staff/admitted/presence; conflicts list after double-admit sync. Count DTO covered in integration.
- Organiser entry to `/door` for scanning on this phone.

---

## Non-blocking notes (for PM to card if wanted)

1. **Conflict “Mark as checked”:** Organiser conflict card lists ticket/holder/doors/times but has no dismiss / “Mark as checked” control yet (handoff 9c).
2. **Signing-key gate:** Start scanning does not wait for a signing key when the pack otherwise loads; offline QR stays blocked until a key exists.
3. **Staging demo run:** Full phone camera continuous scan, silent-switch sound, and VoiceOver door pass remain for staging / device (checklist demo section unchecked).
4. **Camera continuous scan:** Local e2e uses the web paste/token path; physical camera stream is not asserted in CI.

None of these block Accept: core AC, INV-6, flags, docs, accessibility on door routes, and prior per-story QA/Security/Design passes are in place.
