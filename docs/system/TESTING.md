# Testing and verification

For current test results, defect tracking, and module breakdowns, see
[the test report workbook](../test_report.xlsx) and [the test case matrix](../../frontend/tests/test.xlsx).

## Login audit regression

Run `python -m pytest tests/unit/test_login_audit.py tests/unit/test_api_sessions.py tests/unit/test_admin_profile.py -q` from backend.
The login audit suite checks both roles, rejected authentication, failed session creation,
and a persisted audit row in disposable SQLite storage. It never uses the runtime database.
From frontend, run `npx playwright test tests/login_audit.spec.ts --project=chromium`
against the isolated frontend/API origins below. Both locales check the action label,
filter code and CSV output with intercepted API responses.

Commands below assume existing dependencies are installed. They are guidance, not a record that checks have run for a future change.

## Focused backend checks

From `backend/`, run the offline suites:

```powershell
.\venv\Scripts\python.exe -m unittest discover -s tests/unit -p test_camera_lifecycle.py
.\venv\Scripts\python.exe -m unittest discover -s tests/unit -p test_realtime_detection.py
.\venv\Scripts\python.exe -m unittest discover -s tests/unit -p test_admin_profile.py
.\venv\Scripts\python.exe -m unittest discover -s tests/unit -p test_auth_timing.py
.\venv\Scripts\python.exe -m unittest discover -s tests/unit -p test_notification_permissions.py
```

These suites isolate hardware/storage dependencies. Camera checks cover enable/disable, shared webcam leases, confirmation/cooldowns and stale state. Real-time checks cover settings, model scheduling, playback, cancellation, source retention and API handler contracts, including upload rejection before body reads and pause/resume slot handoff between videos. API handlers are exercised in-process with fake sockets; this is not a full network/browser test.

Live source/capture regressions also run with `python -m pytest tests/unit/test_camera_sources.py tests/unit/test_camera_lifecycle.py tests/unit/test_api_security_registration.py -q`.
They cover source preservation/validation, changes during a blocked read, failed
database writes, capture timeouts and independent capture/AI freshness. Devices,
network streams and persistence are mocked.

Use syntax compilation when appropriate:

```powershell
.\venv\Scripts\python.exe -m py_compile main.py app/cameras/manager.py app/detection/detector.py app/detection/rules.py app/detection/scheduler.py app/videos/analyzer.py
```

Compilation does not load the application or verify runtime model accuracy.

`test_admin_profile.py` extracts the actual login/audit route definitions from the feature packages without
importing main. It checks admin/user login roles, profile email validation, audit
pagination, anonymous/user rejection and connection cleanup with a fake repository.
It does not connect to MySQL, load model weights, or start cameras.

`test_auth_timing.py` exercises both credential-verification entry points with
fake lookups and limiter calls, plus real bcrypt checks. It covers missing users,
wrong passwords, dummy matches, account validation, limiter ordering and error
cleanup without importing main or accessing MySQL. Timing distributions are
measured separately; unit tests do not assert wall-clock thresholds.

## Operation audit regression (BUG-026)

Run `python -m pytest tests/unit/test_operation_audit.py tests/unit/test_api_security_registration.py tests/unit/test_notification_permissions.py tests/unit/test_admin_profile.py tests/unit/test_auth_flows.py -q` from backend.
The operation suite exercises real camera/settings/notification routes with fake
managers and delivery, checks failed mutations do not emit successful events, excludes
secret setting values, distinguishes role changes, and covers signup commits even
when OTP delivery fails. A disposable SQLite audit table verifies persisted rows.
The auth-flow fixture also routes audit writes to its disposable database.
Existing user management supports role/status updates and public signup; no admin
user-create or user-delete route exists. These tests do not add those capabilities,
contact real cameras, send bot/email messages or write the runtime MySQL database.


## Dashboard statistics regression

From backend run `python -m pytest tests/unit/test_event_stats.py tests/unit/test_routes_rbac_settings_cameras.py tests/unit/test_private_evidence.py tests/unit/test_event_history.py -q`.
The statistics suite freezes the date and uses disposable SQLite to cover exact
7/30-day calendar boundaries, zero days, actual fire/smoke totals, source filters,
owner isolation, future exclusion, validation/auth and today totals above 50.
Existing camera-only statistics behavior remains the API default.


## Backend offline suite

From `backend/`, install `python -m pip install -r requirements-test.txt` in a
dedicated virtual environment, then run `python -m pytest tests/ -q -rs`.
All tests under `backend/tests/unit/` run offline without connecting to MySQL or
importing `main`. Real-DB concurrency checks and Video Analysis checks were
removed per scope.

## Frontend checks

Account deletion: run `python -m pytest tests/unit/test_user_delete.py -q` from
backend. It exercises the real router and disposable SQLite persistence, checks
retained rows are unchanged, validates authorization/rollback/audit behavior and
rejects deleted-account API/media credentials. It does not prove MySQL DDL or
cross-connection lock behavior. Run `npx playwright test tests/user_delete.spec.ts
--project=chromium` against the isolated frontend/API origins below; both locales
cover self-delete protection, cancel, API failure/retry, deletion and reload with
intercepted requests. No production account is deleted.

From `frontend/`:

```powershell
.\node_modules\.bin\tsc.cmd --noEmit
.\node_modules\.bin\eslint.cmd src/components/CameraGrid.tsx
```

Replace the lint target with files affected by the change. `npm run lint` runs the repository ESLint configuration; `npm run build` verifies the production build when relevant. TypeScript and lint do not substitute for browser interaction checks.

## Audit date range regression (BUG-027)

Run `npx playwright test tests/audit_date_range.spec.ts --project=chromium` from
frontend against the isolated frontend/API origins below. Two locale cases freeze
the browser date and check visible accessible labels, local-today bounds, reversed
range rejection, equal dates, clearing/resetting, inclusive end-day API conversion
and cleared CSV filters. API responses are intercepted; no runtime database is used.

## Browser tests

Login/redirect regressions: start an isolated frontend with
`NEXT_PUBLIC_API_URL=http://127.0.0.1:18080`,
`NEXT_PUBLIC_WS_URL=ws://127.0.0.1:18080` and all `NEXT_PUBLIC_USE_MOCK*` flags false.
Set `BASE_URL` to that frontend, then run
`npx playwright test tests/login_redirect.spec.ts --project=chromium`.
The suite starts its own FastAPI auth routes with a seeded disposable SQLite
account. It uses real bcrypt, Basic login and signed Bearer sessions; only the
MySQL locking syntax is adapted for SQLite; limiter queries and audit writes
run against the disposable database. Unrelated dashboard transports are isolated. It never uses a personal account, runtime DB, camera or notification
provider. Set `PYTHON_BIN` if the backend virtualenv is not at the standard path;
set `PLAYWRIGHT_CHANNEL=chrome` to use installed Chrome. Cases cover username/email
login, saved sessions, external/control-character redirects, internal query/hash
preservation and expired-session recovery. Run the parser matrix with
`node --test tests/safe_redirect.unit.cjs`.

Dashboard transport regressions run offline from `frontend/` with
`npm run test:connection`. They use virtual timers and fake HTTP/WebSocket
transports to cover delayed responses, timeout/retry, stale results, unmount,
HTTP 401/403/429/5xx, serial polling, hidden/offline recovery and alert merging.

`tests/dashboard_connection.spec.ts` checks the actual dashboard with intercepted
API/WebSocket traffic. Start a separate frontend with
`NEXT_PUBLIC_API_URL=http://127.0.0.1:18080`,
`NEXT_PUBLIC_WS_URL=ws://127.0.0.1:18080` and all `NEXT_PUBLIC_USE_MOCK*` flags false.
The dummy API origin must match the test interception; do not point this test at
a production backend. Set `BASE_URL` to that frontend and run
`npx playwright test tests/dashboard_connection.spec.ts --project=chromium`.
Optionally set `PLAYWRIGHT_CHANNEL=chrome` to use installed Chrome.

`npm test` runs Playwright using `frontend/playwright.config.ts`. It targets Chromium and the `BASE_URL` environment variable, defaulting to `http://localhost:3000`. The configuration does not start the application automatically: start the required frontend/backend services first and prepare the account/data fixtures needed by the selected tests.

Existing specs cover authentication, redirects, role gates and API security expectations. Read each spec before running it; older expectations can differ from current backend access rules. Confirm actual responses and intended policy before changing code or weakening a test.

## Manual feature validation

`frontend/tests/monitoring_layout.spec.ts` runs against the same isolated frontend
and mocked API/WS origins below. It verifies user/admin On/Off controls across all
four layouts, page 2, failed-toggle rollback, splitter pointer/keyboard interactions,
camera-area expansion without replacing the stream image, and mobile overflow.
Run `npx playwright test tests/monitoring_layout.spec.ts --project=chromium` with
`BASE_URL` pointing to that frontend. It never enables a real camera. The resize
case also saves `frontend/test-results/monitoring-layout.png` for visual inspection.

`frontend/tests/live_monitoring.spec.ts` uses the isolated API/WS origins above
to check real HLS via the backend feed, image errors/stale capture, source
editing with API validation failure, and detection WebSocket reconnection. Run with
real API/mock flags false and `BASE_URL` pointing to the isolated frontend.

For detection changes, use smoke-only, fire-only, combined and negative footage with known labels. Check confirmation, missing-frame reset, source timestamps, and independent event cooldowns. Exercise uploaded-video pause/resume/restart/stop, reconnects and corrupt inputs. Run camera and video together to observe prioritization, then test camera disable/reconnect and stale overlays.

Measure inference FPS and capture-to-display latency on the target hardware. Separately assess false positives and misses on representative footage. A blank image benchmark or successful model-class inspection is not an accuracy test. State explicitly when physical-camera testing was not performed.

## Documentation checks

The review regressions additionally run with:

```powershell
# backend, offline services only
.\venv\Scripts\python.exe -m pytest tests/unit/test_api_security_registration.py tests/unit/test_event_history.py tests/unit/test_schema_readiness.py -q
# frontend
node --test tests/api_client.unit.cjs tests/dashboard_connection.unit.cjs
```

`frontend/tests/review_regressions.spec.ts` uses intercepted API/WS traffic and
checks server-paged history, status updates and camera-image recovery with an
unchanged token. Use the isolated frontend/API origins documented in
[the review handover](../REVIEW_REFACTOR_PLAN.md#bàn-giao-bản-tích-hợp).

For Markdown-only changes, verify relative links, referenced source paths, code-fence balance and `git diff --check`. Do not start cameras, modify databases or send notifications to validate prose.

## Notification permissions regression checks

`test_notification_permissions.py` mounts the real notification router using the
bootstrap module's registration AST without importing main. It stubs database lookups,
audit writes and bot delivery while exercising actual verified/blocked-account
checks, account-owned CRUD/test for both roles, validation/conflicts, settings permissions
and the global test-delivery route. It never changes Aiven data or sends messages.

`frontend/tests/notification_permissions.spec.ts` covers user Add/save/reload for
both channels, owned recipient management controls, admin-only system settings and API error states.
Run `npx playwright test tests/notification_permissions.spec.ts --project=chromium`
against a local frontend with real-API/mock-auth flags disabled. The spec intercepts
all auth/notification/settings API requests; do not run against a production site.
Set BASE_URL for the local frontend; PLAYWRIGHT_CHANNEL=chrome optionally uses
installed Chrome. Browser persistence is simulated; production DB persistence is
covered separately by the MySQL suite on an empty disposable *_test database.

`test_owned_notifications.py` exercises the real recipient repository on disposable
SQLite storage (never a runtime fallback), including cross-account CRUD denial,
owner-scoped uniqueness/capacity, legacy quarantine, independent active flags and
cooldowns, and delivery without legacy global destinations. Run it alongside
`test_notification_permissions.py` and the camera notification suites.

## Package refactor checks

Application code lives under `backend/app/`. Offline suites live under
`tests/unit/`. Shared safety helpers remain at `tests/`. Run
`python -m pytest tests -q -rs` for the offline suite or
`python -m compileall -q app scripts tests main.py` for syntax checks.
`tests/source.py` reads the real route/schema/bootstrap ASTs without importing
`main`; `tests/mocks.py` patches both canonical module names and package bindings.
The public entry point remains `uvicorn main:app`; Alembic revision history and
runtime/model paths are unchanged.


## Audit/History and API sessions

Offline backend checks: `python -m pytest tests/unit/test_api_sessions.py tests/unit/test_audit_pagination.py tests/unit/test_auth_timing.py tests/unit/test_admin_profile.py tests/unit/test_event_history.py tests/unit/test_notification_permissions.py tests/unit/test_api_security_registration.py -q`.
Frontend transport checks: `node --test tests/list_performance.unit.cjs tests/api_client.unit.cjs`.
`tests/list_performance.spec.ts` exercises the actual History/Audit pages with all API requests intercepted at `http://127.0.0.1:18080`. Start an isolated frontend with that API origin and all mock flags false, then run Playwright with `BASE_URL` pointing at the frontend and optionally `PLAYWRIGHT_CHANNEL=chrome`. It checks debounced searches, cached history page navigation, server audit pagination and complete filtered CSV export. It does not contact MySQL or send bot messages.


History/Audit search regressions in `test_event_history.py` and
`test_audit_pagination.py` cover trimmed, case/accent-insensitive terms,
Vietnamese history type/status labels, literal SQL wildcards and export watermarks.
Production search applies `utf8mb4_unicode_ci` to search expressions only; stored
values and equality filters retain their existing collation. Offline SQLite tests
use a Unicode folding function; MySQL collation behavior still requires an
integration check on a disposable MySQL database.
