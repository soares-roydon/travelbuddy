# TravelBuddy — Coding Agent Instructions

Read this file first on every session. Do not write code before reading the relevant sections of:

* `docs/TravelBuddy-SRS-v1.2.md`

* `docs/travelbuddy-api-spec-v1.1.md`

* `packages/contracts/src/index.ts`

## 1. Non-Negotiable Rules

1. **Spec is the source of truth.** Never invent endpoints, fields, WebSocket message types, or error codes. If something is missing, stop and propose a spec/contract update first.

2. **Never persist live location (BR-019, NFR-012, NFR-031, NFR-032).** Coordinates from live trips exist only in transient Node process memory (`SessionState`) and are discarded on disconnect, trip end, or 2 minutes idle. Never write them to Postgres, Redis, Pub/Sub, queues, logs, metrics, or error reports.

3. **Native WebSockets only.** Use `@fastify/websocket` (`GET /v1/live-trips/{tripId}/ws`) with first-message ticket auth. Do **not** install or use Socket.IO. Never put tickets or coordinates in URLs/query strings.

4. **Contracts first.** All REST and WebSocket payloads must be validated with TypeBox schemas imported from `@travelbuddy/contracts` (`packages/contracts`).

5. **Service-layer ownership.** Every write and private read must check `userId` ownership in `service.ts` and scope SQL in `repo.ts` (`WHERE user_id = $1`). Return `404 not_found` for resources owned by another user (except `PATCH`/`DELETE /v1/reviews/{id}`, which return `403 forbidden` per FR-095).

6. **Units & naming.** UTC ISO-8601 timestamps (`Z`), distances in meters (`*M`), durations in seconds (`*S`). Never mix straight-line and road distances (BR-009). JSON is `camelCase`; Postgres columns are `snake_case` (mapped in `repo.ts`).

7. **Traceability.** Include SRS IDs (`FR-xxx`, `BR-xxx`, `NFR-xxx`, `AC-xxx`) in route comments and test descriptions.

## 2. Layering & Architecture (`apps/api`)

Each module under `apps/api/src/modules/<module>/` follows strict boundaries:

* `routes.ts`: Fastify plugin, TypeBox schema wiring, auth hook, calls `service.ts`, formats reply. Zero SQL, zero business rules.

* `service.ts`: Business rules, ownership checks, transactions. Takes `userId` explicitly. Throws typed `AppError(code, status, detail)`.

* `repo.ts`: SQL queries only (PostGIS spatial queries in raw SQL). Maps `snake_case` <-> `camelCase`.

* Pure logic (`itineraries/engine/`, `live-trips/detector.ts`, `live-trips/state-machine.ts`, `shared/scorer.ts`): **zero I/O**, 100% unit-testable with fixtures.

## 3. Module Ownership Map (for Independent / Parallel Work)

When assigned a module, only modify files in your module's `src` and `test` directories. Do **not** edit `packages/contracts`, `db/migrations`, or `apps/api/src/plugins/` unless explicitly tasked with foundation work.

| Module | Directory | Spec Sections | Traceability | 
| ----- | ----- | ----- | ----- | 
| `identity` | `apps/api/src/modules/identity/` | API §4.2, §9 | FR-001..007, FR-104..105, AC-001, AC-020, AC-025 | 
| `places` | `apps/api/src/modules/places/` | API §4.3 | FR-008..025, FR-052..060, FR-099, AC-002..004 | 
| `itineraries` | `apps/api/src/modules/itineraries/` | API §4.4 | FR-026..051, FR-100..103, AC-005..010, AC-021, AC-024 | 
| `routes-api` | `apps/api/src/modules/routes-api/` | API §4.5, §10.2 | FR-037, FR-051, FR-055, NFR-014 | 
| `live-trips` | `apps/api/src/modules/live-trips/` | API §4.6, §5 | FR-061..073, FR-096..097, BR-011..013, BR-019, NFR-030..032, AC-011..013, AC-022..023 | 
| `alternatives` | `apps/api/src/modules/alternatives/` | API §4.6 (alternatives) | FR-074..083, FR-098, BR-014, BR-017, AC-014..015 | 
| `reviews` | `apps/api/src/modules/reviews/` | API §4.7, §4.8 | FR-084..095, FR-105..106, NFR-008, AC-016..018 | 
| `internal` | `apps/api/src/modules/internal/` | API §6, §7 | FR-087, FR-105, NFR-008, AC-017 | 
| `media-worker` | `apps/media-worker/` | API §6 | NFR-008, `packages/contracts/media/job.schema.json` | 

## 4. Independent Module Workflow & Testing Gate

Always follow this loop when implementing or modifying a module:

1. **Plan first:** Read the module's spec sections and `packages/contracts/src/index.ts`. List every endpoint, error code, DB table, and test case before editing code.

2. **Build contracts first (if changed):** `pnpm --filter @travelbuddy/contracts build`

3. **Implement in order:** `repo.ts` -> pure logic (if any) -> `service.ts` -> `routes.ts` (and `ws.ts` for `live-trips`).

4. **Test independently:**

   * Pure unit tests: `pnpm --filter @travelbuddy/api test -- test/<module>/*.unit.test.ts`

   * Contract/integration tests (uses `buildApp()` + `app.inject()` against isolated test Postgres+PostGIS & Redis, with external Google/Routing/S3 stubbed):
     `pnpm --filter @travelbuddy/api test -- test/<module>/`

   * Required coverage per endpoint: happy path, `400 validation_failed`, `401 unauthorized`, ownership failure (`403`/`404`), and every module-specific `409`/`422` error code.

   * For `live-trips`: include the **NFR-032 privacy scan** asserting sent coordinates do not appear in any Postgres table, Redis key, or captured pino log.

5. **Definition of Done:** Typecheck (`pnpm turbo run typecheck`), lint, and all module tests pass with zero warnings.