# TravelBuddy API Specification (v1.1)

Status: draft for implementation. Derived from SRS v1.2 (25 Nov 2026) and the system architecture diagram.
Stack: Fastify 5 (Node, TypeScript) · `@fastify/websocket` (native RFC 6455 WebSockets) · PostgreSQL + PostGIS · Redis · S3-compatible object storage · Next.js (web) · separate media worker · Turborepo.

---

## 0. How to use this document (read first, coding agents)

- This file is the contract for `apps/api`. Do not invent endpoints, fields, or error codes that are not listed here. If something is missing, add it here first, then implement.
- Items marked **Assumption** are decisions made to unblock work. They can change, but change them here and in `packages/contracts` together.
- Requirement IDs (FR-xxx, NFR-xxx, BR-xxx) refer to SRS v1.2. Keep them in test names and route comments for traceability.
- Hard rules that apply everywhere:
  1. **Live location is never persisted** (BR-019, NFR-012). It is never written to Postgres, Redis, queues, logs, metrics, or error reports. See sections 2.9 and 5.
  2. Every write checks ownership in the service layer, not only in the route.
  3. All request, response, and WebSocket message bodies are validated by TypeBox schemas from `packages/contracts`.
  4. Dates are UTC, distances are meters, durations are seconds.

---

## 1. Monorepo layout and contracts

```
travelbuddy/
  AGENTS.md                     # Always-on rules for coding agents
  turbo.json
  package.json                  # workspaces
  docs/
    TravelBuddy-SRS-v1.2.md
    travelbuddy-api-spec-v1.1.md
  apps/
    api/                        # Fastify backend (this spec)
      src/
        app.ts                  # builds the Fastify instance (used by tests)
        server.ts               # listens
        plugins/                # db, redis, auth, errors, rate-limit, websocket, routing, storage
        modules/
          identity/             # routes.ts, service.ts, repo.ts
          places/               # includes taxonomy
          itineraries/          # manager + engine/ (pure functions)
          live-trips/           # routes.ts, ws.ts, detector.ts, state-machine.ts
          alternatives/
          reviews/              # includes media upload tickets
          routes-api/           # directions endpoint (name avoids clash with "routes")
          internal/             # media worker callback
        shared/                 # scorer, geo helpers, token guard, routing adapter
      test/
    web/                        # Next.js frontend
    media-worker/               # C++ (or any language) consumer of the media job stream
  packages/
    contracts/                  # TypeBox schemas -> OpenAPI + TS types; media job JSON schemas
    config/                     # tsconfig, eslint presets
  db/
    migrations/                 # versioned SQL
    seed/                       # places, categories, interests, external ratings (data loads)
```

**Contract flow**

1. Schemas live in `packages/contracts/src/` (TypeBox). The API uses them for validation and serialization.
2. `@fastify/swagger` emits `openapi.json` at build. The web app generates a typed client from it (for example `openapi-typescript` + `openapi-fetch`).
3. The media worker contract (section 6) is plain JSON Schema in `packages/contracts/media/job.schema.json`.
4. Turbo task order: `contracts#build` -> `api#build`, `web#build`. `api#test` depends on `contracts#build`.

---

## 2. Conventions

### 2.1 Base URL and versioning
- All public REST routes are under `/v1`. Internal routes are under `/internal/v1` and are not exposed through the API gateway.
- Realtime uses native WebSockets (`@fastify/websocket`) at `GET /v1/live-trips/{tripId}/ws` (section 5).
- OpenAPI JSON: `GET /v1/openapi.json` (non-production or protected).

### 2.2 Format
- JSON only. Request `Content-Type: application/json`. Responses `application/json`; errors `application/problem+json`.
- Property names are `camelCase`. Database columns are `snake_case`. Map in the repo layer.
- Unknown request properties are rejected (`additionalProperties: false`).
- `null` means "known to be empty". An absent optional field means "not provided".
- All live-trip and alternatives responses set `Cache-Control: no-store` to prevent any client or proxy caching of trip state.

### 2.3 Identifiers and types
- IDs are UUID strings (UUIDv7 preferred).
- Timestamps: ISO 8601 UTC with `Z`. Dates: `YYYY-MM-DD`.
- Coordinates: `{ "lat": number, "lng": number }` (WGS84). Latitude -90..90, longitude -180..180.
- Distance fields end in `M`, durations in `S`.
- **Straight-line and road distances are never mixed** (BR-009). Fields that carry a distance either say `straightLineM` or live inside a route leg with `source`.

### 2.4 Authentication
- Access token: JWT, 15 minutes, sent as `Authorization: Bearer <token>`. Claims: `sub` (user id), `iat`, `exp`.
- Refresh token: opaque, 30 days, rotating, stored only as a hash in `refresh_tokens`. Sent in an `httpOnly`, `Secure`, `SameSite=Lax` cookie named `tb_refresh`, path `/v1/auth`. **Assumption:** web and API share a registrable domain (for example `app.example.com` and `api.example.com`) so the cookie is same-site.
- Reuse of an already-rotated refresh token revokes the whole token family and returns `401 token_reuse_detected`.
- Auth levels used below: **Public**, **User** (valid access token), **Internal** (service token, section 7).

### 2.5 Errors (RFC 9457 problem details)
```json
{
  "type": "https://api.travelbuddy.example/problems/validation_failed",
  "title": "Validation failed",
  "status": 400,
  "code": "validation_failed",
  "detail": "body/days must be >= 1",
  "requestId": "req_01H...",
  "errors": [{ "path": "/days", "message": "must be >= 1" }]
}
```
- `code` is the stable machine-readable value (catalog in section 8). Clients branch on `code`, never on `detail`.
- `errors` appears only for `validation_failed`.
- Never leak stack traces, SQL, or internal ids.

### 2.6 Pagination
- Cursor based: `?limit=` (default 20, max 50) and `?cursor=`. Response `{ items: T[], nextCursor: string | null }`.
- Cursors are opaque base64url strings.

### 2.7 Idempotency and concurrency
- `Idempotency-Key` header (any string up to 80 chars) is accepted on: `POST /v1/itineraries`, `POST /v1/places/{placeId}/reviews`, `POST /v1/live-trips`, and stop/alternative mutations. Same key plus same user within 24 hours replays the original response. Store keys in Redis.
- Itineraries use `If-Match: <version>` on `PUT`. Live trips use `expectedVersion` in the body. Mismatch returns `409 version_conflict` with the latest object in `latest`.

### 2.8 Rate limits (`@fastify/rate-limit`, Redis store)
| Scope | Limit |
| --- | --- |
| `/v1/auth/*` | 10 per minute per IP |
| `POST /v1/itineraries/generate` | 6 per minute per user |
| `POST /v1/routes/directions` | 30 per minute per user |
| Media upload tickets | 20 per hour per user |
| Everything else | 120 per minute per user (60 per IP if anonymous) |

Responses include `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`. Exceeded: `429 rate_limited` with `Retry-After`.

### 2.9 Logging and privacy (NFR-030, NFR-031, BR-019)
- Use pino. Redact `req.headers.authorization`, `req.headers.cookie`, `res.headers["set-cookie"]`.
- A custom `req` serializer strips the query parameters `near`, `lat`, `lng`, `bbox` from logged URLs.
- **Coordinates that identify the user's own position go in POST bodies or WebSocket frames, never in query strings** (alternatives search, directions).
- WebSocket handlers for `position` must not log payloads, and error handlers must not attach them to error reports.
- Add a request id to every response: `x-request-id`.
- NFR-032 test: run a full live trip against a test database, then scan all tables, Redis keys, and captured logs for the coordinates that were sent. Expect none.

### 2.10 Caching
- `GET /v1/taxonomy`: `Cache-Control: public, max-age=3600` plus `ETag`.
- `GET /v1/places/{id}`: `ETag`, `Cache-Control: private, max-age=60`.
- All other responses: `Cache-Control: no-store`.

### 2.11 CORS
- Allow only origins in `CORS_ORIGINS`. Allow credentials. Allowed headers: `Authorization, Content-Type, Idempotency-Key, If-Match`. Exposed headers: `x-request-id, ETag, RateLimit-*`.

---

## 3. Shared schemas

The canonical TypeBox definitions live in `packages/contracts/src/index.ts`. Key shapes:
- `User`: `{ id, email, username, displayName, avatarUrl, providers, createdAt }`
  - `username`: 3–30 chars, lowercase `^[a-z0-9_]+$`, unique.
  - `avatarUrl`: CDN URL (`{CDN_BASE_URL}/avatars/{uploadId}/medium.webp`) or `null`.
- `Review.author`: `{ id, username, displayName, avatarUrl }`
- `PlaceSummary`: `{ id, name, location, locality, categories, rating, thumbnailUrl, openingHours?, straightLineM? }` (`openingHours` is populated on `GET /v1/places`, `Itinerary`, `LiveTrip`, and `AlternativeResult` so clients can display open/closed status on summary cards).
- `MediaUpload`: `{ id, purpose: "review_photo" | "profile_image", status, rejectionReason, photo, avatarUrls }`

---

## 4. REST endpoints

Format per endpoint: auth, request, success response, errors. Errors listed are in addition to the common ones: `400 validation_failed`, `401 unauthorized` (for User endpoints), `429 rate_limited`, `500 internal_error`.

### 4.1 System

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/healthz` | Public | Liveness. `200 { "status": "ok" }` |
| GET | `/readyz` | Public (private network) | Readiness. Checks Postgres and Redis. `503` if either fails. |
| GET | `/v1/openapi.json` | Public in dev | OpenAPI document |

### 4.2 Identity (FR-001 to FR-007, FR-104, FR-105, NFR-005 to NFR-009)

#### POST `/v1/auth/register`
- Auth: Public.
- Body: `{ email: string; password: string; username: string; displayName: string }`
  - `email`: valid, lowercased, max 254.
  - `password`: 10 to 128 chars.
  - `username`: 3 to 30 chars, lowercased, matches `^[a-z0-9_]+$`.
  - `displayName`: 1 to 50 chars.
- `201` `AuthResult` and `Set-Cookie: tb_refresh`.
- Errors: `409 email_taken`, `409 username_taken`.
- Notes: hash with Argon2id. Create `users` row only (no `auth_identities` row for password sign-up).

#### POST `/v1/auth/login`
- Auth: Public. Body: `{ email, password }`. `200` `AuthResult` + cookie.
- Errors: `401 invalid_credentials` (same response for unknown email and wrong password).

#### POST `/v1/auth/google`
- Auth: Public. Body: `{ idToken: string }` (Google ID token obtained by the web app).
- `200` `AuthResult` + cookie. Creates the user on first sign-in with an auto-generated unique lowercase `username` (derived from email local-part + random suffix on collision) and `avatarUrl: null`; links by verified email when a password user exists.
- Errors: `401 invalid_google_token`.
- **Assumption:** ID token flow (Google Identity Services in the Next.js app). The server verifies signature, `aud` = `GOOGLE_CLIENT_ID`, `iss`, `exp`, and `email_verified`.

#### POST `/v1/auth/refresh`
- Auth: Public (cookie). No body. `200` `{ accessToken, expiresInS }` + rotated cookie.
- Errors: `401 invalid_refresh_token`, `401 token_reuse_detected`.

#### POST `/v1/auth/logout`
- Auth: Public (cookie). `204`. Revokes the presented refresh token family and clears the cookie.

#### GET `/v1/me`
- Auth: User. `200` `User`.

#### PATCH `/v1/me`
- Auth: User. Body: `{ displayName?: string; username?: string; avatarUploadId?: UUID | null }`. `200` `User`.
- Rules:
  - `username`: lowercased, matches `^[a-z0-9_]+$`, 3..30 chars.
  - `avatarUploadId`: UUID of a `profile_image` upload owned by the caller (must be `processing` or `ready`; `avatarUrl` becomes non-null once `ready`). Passing `null` clears the profile image and queues the old avatar objects for deletion.
- Errors: `409 username_taken`, `422 invalid_upload`.

#### POST `/v1/me/password`
- Auth: User. Body: `{ currentPassword: string; newPassword: string }`. `204`. Revokes all refresh tokens except the current one.
- Errors: `401 invalid_credentials`, `409 no_password_set` (Google-only account).

#### DELETE `/v1/me`
- Auth: User. Body: `{ password?: string }` (required for password accounts). `204`.
- Deletes the user and their itineraries, trips, sessions, and queues avatar/review photo objects for deletion. Reviews are deleted too and place aggregates are recomputed in the same transaction.

### 4.3 Taxonomy and places (FR-008 to FR-025, FR-052 to FR-060)

#### GET `/v1/taxonomy`
- Auth: Public. `200` `Taxonomy`. Ordered by `sortOrder`. About 11 groups and 42 interests, so it is returned whole. The client shows groups first, then only the interests of the chosen groups (FR-099).

#### GET `/v1/places`
- Auth: Public.
- Query: `q`, `near` (`lat,lng`), `radiusM` (`100..100000`, requires `near`), `bbox` (`west,south,east,north`), `groupId` (repeatable), `interestId` (repeatable), `limit`, `cursor`.
- `200` `Page<PlaceSummary>`. Includes `openingHours` when available. Sort: with `near`, by distance ascending; with `q`, by relevance; otherwise by name. Inactive places are never returned.
- Errors: `400 invalid_bbox`.
- SQL notes: `ST_DWithin` for radius, `bbox` via `ST_MakeEnvelope`, GiST index on `places.geom`.

#### GET `/v1/places/markers`
- Auth: Public. Query: `bbox` (required), `groupId` (repeatable), `limit` (default 300, max 500).
- `200` `{ items: PlaceMarker[] }`. Lightweight feed for the map (FR-053, FR-059). Tapping a marker calls `GET /v1/places/{id}`.

#### GET `/v1/places/{placeId}`
- Auth: Public. `200` `Place`. Errors: `404 not_found` (also for inactive places).

### 4.4 Itineraries (FR-026 to FR-051, FR-099 to FR-103)

#### POST `/v1/itineraries/generate`
- Auth: User (BR-001, FR-004). Idempotent in effect, nothing is stored (FR-039).
- Body: `{ start, startDate, days (1..14), radiusM (1000..100000), picks (1..11), stopsPerDay? (3..5, default 4) }`.
- `200` `ItineraryDraft`.
- Errors: `422 outside_service_area`, `422 invalid_pick`, `422 no_candidates`.
- Behavior (engine, pure functions in `modules/itineraries/engine`):
  1. Candidates: active places within `radiusM` (straight-line from `start`) that sit in a picked group.
  2. Score each: `w_s*S + w_b*B + w_r*bayes(rating, reviews) + w_v*volume + w_t*T`. Weights come from `scoring_config`, starting at S = 0.45, B = 0.10.
  3. A group picked with an empty `interestIds` counts every place in it as an interest match at 60% of the interest weight (FR-100).
  4. Group-only places fill remaining stops only, capped at 25% of all stops (FR-101).
  5. Take `days * stopsPerDay` places, cluster by location into days, balance scores across days.
  6. Order each day with a travel-time matrix from the routing adapter (nearest neighbour then 2-opt). Fallback to straight-line × detour factor with `source: "estimated"` + `routing_estimated` warning (FR-037, NFR-014).
  7. Opening hours are a soft preference (`outside_opening_hours` warning).
  8. Each stop gets a `reason` (FR-103).

#### POST `/v1/itineraries`
- Auth: User. Header: optional `Idempotency-Key`. Body: `ItineraryInput`.
- `201` `Itinerary` with `Location` header.
- Errors: `422 invalid_place`, `422 invalid_pick`, `409 itinerary_limit_reached` (**Assumption:** max 50 saved itineraries per user).

#### GET `/v1/itineraries`
- Auth: User. Query: `limit`, `cursor`. `200` `Page<ItinerarySummary>`. Newest first.

#### GET `/v1/itineraries/{itineraryId}`
- Auth: User. `200` `Itinerary` with `ETag: "<version>"`. Errors: `404 not_found`.

#### PUT `/v1/itineraries/{itineraryId}`
- Auth: User. Header: `If-Match: <version>` (required). Body: `ItineraryInput`. Full replacement.
- `200` `Itinerary` with new version.
- Errors: `404 not_found`, `409 version_conflict`, `428 precondition_required`.

#### PATCH `/v1/itineraries/{itineraryId}`
- Auth: User. Body: `{ title?: string | null }`. `200` `Itinerary`. Does not require `If-Match`; bumps `updatedAt`, not `version`.

#### DELETE `/v1/itineraries/{itineraryId}`
- Auth: User. `204`. Errors: `404 not_found`, `409 itinerary_in_active_trip`.

#### GET `/v1/itineraries/{itineraryId}/routes`
- Auth: User. `200` `RoutesResponse` (FR-050, FR-051). When routing is down: `source: "estimated"` and `geometry: null`.

### 4.5 Routes (helper for the map)

#### POST `/v1/routes/directions`
- Auth: User. Body: `{ origin: Coordinates; destination: Coordinates }`.
- `200` `{ distanceM, durationS, source: "road" | "estimated", geometry: string | null }`.

### 4.6 Live trips (FR-061 to FR-073, FR-096, FR-097)

Allowed stop transitions and invariants are in section 5.4. Realtime WebSocket protocol is in section 5. REST gives the same mutations so the app works without a WebSocket.

#### POST `/v1/live-trips`
- Auth: User. Header: optional `Idempotency-Key`. Body: `{ itineraryId: UUID; dayNo?: number }` (default 1).
- `201` `LiveTrip`. First stop becomes `current`, rest `upcoming`.
- Errors: `404 not_found`, `422 invalid_day`, `409 trip_already_active` (body includes `activeTripId`).

#### GET `/v1/live-trips/active`
- Auth: User. `200` `LiveTrip`, or `404 not_found` when none.

#### GET `/v1/live-trips`
- Auth: User. Query: `limit`, `cursor`. `200` `Page<LiveTripSummary>`. History contains statuses and visit times only, never locations (FR-072).

#### GET `/v1/live-trips/{tripId}`
- Auth: User. `200` `LiveTrip`. Errors: `404 not_found`.

#### POST `/v1/live-trips/{tripId}/ws-ticket`
- Auth: User. No body. `200` `{ ticket: string; expiresInS: 30; wsPath: string }`, where `wsPath` is `/v1/live-trips/{tripId}/ws`.
- Errors: `404 not_found`, `409 trip_not_active`.
- Ticket: 32 random bytes (base64url) stored in Redis as `ws_ticket:{hash}` = `{ userId, tripId }` with 30 s TTL, deleted on first use (`GETDEL`). Contains no location.

#### PATCH `/v1/live-trips/{tripId}/stops/{stopId}`
- Auth: User. Header: optional `Idempotency-Key`. Body: `{ status: "visited" | "skipped" | "upcoming"; expectedVersion: number }`.
- `200` `LiveTrip` (full, with new `version`).
- Errors: `404 not_found`, `409 trip_not_active`, `409 invalid_transition`, `409 version_conflict` (body has `latest: LiveTrip`).

#### POST `/v1/live-trips/{tripId}/alternatives/search`
- Auth: User. Body: `{ origin: Coordinates; limit?: number; groupIds?: UUID[]; interestIds?: UUID[]; maxStraightLineM?: number }`.
  - `origin` is used for this request only and never stored.
- `200` `{ items: AlternativeResult[] }`.
- Errors: `404 not_found`, `409 trip_not_active`.

#### POST `/v1/live-trips/{tripId}/alternatives/apply`
- Auth: User. Header: optional `Idempotency-Key`.
- Body: `{ placeId: UUID; mode: "replace" | "add"; replaceStopId?: UUID; position?: number; expectedVersion: number }`.
- `200` `LiveTrip`. The saved itinerary is not modified.
- Errors: `404 not_found`, `409 trip_not_active`, `409 invalid_transition`, `409 version_conflict`, `422 invalid_place`.

#### GET `/v1/live-trips/{tripId}/routes`
- Auth: User. `200` `{ legs: RouteLeg[] }` between remaining (unresolved) stops.

#### POST `/v1/live-trips/{tripId}/end`
- Auth: User. No body. `200` `LiveTrip` with `status: "ended"`, `endedAt` set. Idempotent. Also closes any active WebSocket (section 5.2) and discards any in-memory position.

#### DELETE `/v1/live-trips/{tripId}`
- Auth: User. `204`. Only ended trips (OI-015). Errors: `409 trip_still_active`.

### 4.7 Reviews, ratings, photos (FR-084 to FR-095, FR-106)

#### GET `/v1/places/{placeId}/reviews`
- Auth: Public (`isMine` is false when anonymous). Query: `sort` = `recent` | `rating_desc` | `rating_asc`, `limit`, `cursor`.
- `200` `Page<Review>`. Author includes `id`, `username`, `displayName`, and `avatarUrl`. Only `ready` photos are included.

#### GET `/v1/places/{placeId}/photos`
- Auth: Public. Query: `limit`, `cursor`. `200` `Page<Photo>` (community and curated, ready only, newest first).

#### POST `/v1/places/{placeId}/reviews`
- Auth: User. Header: optional `Idempotency-Key`.
- Body: `{ rating: 1|2|3|4|5; body?: string; photoUploadIds?: UUID[] }` (up to 5 `review_photo` uploads, owned by caller and not yet attached).
- `201` `Review`.
- Errors: `404 not_found`, `409 review_exists`, `422 invalid_upload`.

#### PATCH `/v1/reviews/{reviewId}`
- Auth: User (author only). Body: `{ rating?, body?: string | null, addPhotoUploadIds?: UUID[], removePhotoIds?: UUID[] }`. `200` `Review`.
- Errors: `404 not_found`, `403 forbidden`, `422 invalid_upload`, `422 photo_limit_exceeded`.

#### DELETE `/v1/reviews/{reviewId}`
- Auth: User (author only). `204`. Errors: `404 not_found`, `403 forbidden`.

#### GET `/v1/me/reviews`
- Auth: User. Query: `limit`, `cursor`. `200` `Page<Review>` (newest first).

#### POST `/v1/reviews/{reviewId}/report`
- Auth: User. Body: `{ reason: "spam" | "abusive" | "inappropriate_photo" | "other"; details?: string }`. `202`.
- Errors: `404 not_found`, `409 already_reported`.

### 4.8 Media uploads (FR-087, FR-105, NFR-008)

Flow: request ticket -> PUT file to storage -> complete -> worker processes -> status becomes `ready` or `rejected`.

#### POST `/v1/media/uploads`
- Auth: User. Body: `{ contentType: "image/jpeg" | "image/png" | "image/webp"; sizeBytes: number; purpose: "review_photo" | "profile_image" }`.
  - `review_photo`: `sizeBytes` 1..8388608 (8 MB).
  - `profile_image`: `sizeBytes` 1..5242880 (5 MB).
- `201` `{ upload: MediaUpload; put: { url: string; headers: Record<string,string>; expiresAt: ISODateTime } }`. Presigned S3 `PUT` for `uploads/raw/{uploadId}`, valid 10 minutes, with `Content-Type` and `Content-Length` pinned.
- Errors: `415 unsupported_media_type`, `413 payload_too_large`, `429 rate_limited`.

#### POST `/v1/media/uploads/{uploadId}/complete`
- Auth: User (owner). No body. `202` `MediaUpload` with `status: "processing"`. Verifies S3 `HEAD`, publishes job to Redis Stream `media:jobs`. Idempotent.
- Errors: `404 not_found`, `409 upload_not_found_in_storage`.

#### GET `/v1/media/uploads/{uploadId}`
- Auth: User (owner). `200` `MediaUpload`.

---

## 5. Live trip realtime protocol (Native WebSockets)

### 5.1 Connection & authentication
- Library: `@fastify/websocket` (built on `ws`, standard RFC 6455 WebSockets). **Do not use Socket.IO.**
- Endpoint: `GET /v1/live-trips/{tripId}/ws` (upgraded to `wss://`).
- **First-message authentication (never put tickets in URLs):**
  1. Client calls `POST /v1/live-trips/{tripId}/ws-ticket` to obtain a single-use `ticket`.
  2. Client opens `new WebSocket("wss://{host}/v1/live-trips/{tripId}/ws")`.
  3. Within **5 seconds** of `open`, client MUST send:
     ```json
     { "type": "auth", "payload": { "ticket": "<ticket>" } }
     ```
  4. Server runs `GETDEL ws_ticket:{hash}` in Redis, verifies `ticket.tripId === tripId` and that the trip is `active`.
  5. On failure or timeout, server sends `{ "type": "error", "payload": { "code": "invalid_ticket", "message": "Invalid or expired ticket" } }` and closes with code `4401`.
  6. On success, server registers the socket in an in-memory map `activeSockets.get(tripId)`. If an older socket exists for the same `tripId`, send `session.closed { reason: "superseded" }` and close it with `4409`.
  7. Server immediately sends `{ "type": "trip.state", "payload": <LiveTrip> }`.

### 5.2 JSON message envelope & events

All frames are UTF-8 JSON text frames validated against `packages/contracts` WebSocket schemas. Max payload size: `16 KB`.

Client to server (`WsClientMessage`):

| `type` | `requestId` | `payload` | Response / Notes |
| --- | --- | --- | --- |
| `auth` | optional | `{ ticket: string }` | Must be first message within 5 s. Server replies with `trip.state` or closes `4401`. |
| `ping` | optional | `{ ts?: ISODateTime }` | Client sends every 25 s. Server replies `{ type: "pong", payload: { ts } }`. |
| `position` | none | `{ lat, lng, accuracyM, ts }` | About every 10 s while moving. Drop if `accuracyM > 50`. Replaces in-memory fix. **Never log.** |
| `alternatives.request` | required | `{ limit?, groupIds?, interestIds?, maxStraightLineM? }` | Server replies with `alternatives.response` matching `requestId`. If no fix, `{ ok: false, code: "no_position" }`. |
| `stop.mark` | required | `{ stopId, status, expectedVersion, idempotencyKey }` | Server replies with `stop.mark.ack` matching `requestId`. Same rules as REST `PATCH`. |

Server to client (`WsServerMessage`):

| `type` | `requestId` | `payload` | When |
| --- | --- | --- | --- |
| `pong` | optional | `{ ts: ISODateTime }` | Reply to `ping`. |
| `trip.state` | none | `LiveTrip` | On auth success, and after every state change (auto arrival, manual mark, REST call, alternative applied). |
| `arrival.detected` | none | `{ stopId, visitedAt }` | When detector marks a stop visited (sent before matching `trip.state`). |
| `alternatives.response` | echoed | `{ ok: true, items } \| { ok: false, code }` | Reply to `alternatives.request`. Failure `code` values: `no_position` (no GPS fix or fix older than 2 min), `service_unavailable` (alternatives service not yet registered on this instance). |
| `stop.mark.ack` | echoed | `{ ok: true, trip } \| { ok: false, code, latest? }` | Reply to `stop.mark`. |
| `session.closed` | none | `{ reason: "trip_ended" \| "superseded" \| "idle_timeout" }` | Sent just before server closes socket. |
| `error` | optional | `{ code, message }` | Non-fatal validation or protocol error (e.g., `invalid_position`, `invalid_message`). |

**WebSocket Close Codes:**
- `1000`: Normal close (`trip_ended`).
- `4401`: Unauthenticated / invalid or expired ticket / auth timeout.
- `4404`: Trip not found or not active.
- `4408`: Idle timeout (15 minutes with no `position` or action message).
- `4409`: Superseded by a newer connection for the same trip.

**Rules:**
- Mutations from WebSocket and REST share the exact same service functions and `version` check.
- For multi-instance deployments, REST mutations publish `trip.state` to Redis Pub/Sub channel `trip:events:{tripId}` so the instance holding the socket forwards it. **Never publish coordinates to Redis Pub/Sub.**
- Reconnect: client calls `POST /v1/live-trips/{tripId}/ws-ticket` again with exponential backoff (1 s, 2 s, 5 s, 10 s, max 10 s). While disconnected, REST endpoints remain fully usable (FR-096).

### 5.3 In-memory position state (never persisted)
```ts
// Lives only on the active WebSocket session object in the Node process
interface SessionState {
  lastFix: { lat: number; lng: number; accuracyM: number; receivedAt: number } | null;
  candidate: { stopId: UUID; since: number; goodFixes: number } | null;
}
```
- Discard `lastFix` on socket `close`, on trip end, or when `now - receivedAt > 120_000` ms (2 minutes, OI-011). Run a 30 s sweep interval per socket (cleared on `close`).
- Never copy `lastFix` to Redis, Postgres, logs, metrics, tracing spans, or error reports.

### 5.4 Stop state machine and arrival detection (FR-065 to FR-070, BR-011 to BR-013)

Invariants enforced after every change inside one transaction with `SELECT ... FOR UPDATE` on the trip row:
1. Stops have unique `position` 1..n.
2. Among unresolved stops (`upcoming` or `current`), the lowest `position` is `current`; all others are `upcoming`.
3. If no stop is unresolved, `currentStopId = null` and `allStopsResolved = true`. Trip stays `active` until ended.
4. Each accepted change increments `live_trips.version` by 1.

Allowed transitions: `current -> visited|skipped`, `upcoming -> visited|skipped`, `skipped -> upcoming`. `visited -> anything` is rejected with `409 invalid_transition`.

Arrival detector (`live-trips/detector.ts`, pure function):
- `arrivalRadiusM`: 75 default (per-place override `places.arrival_radius_m`), `accuracyLimitM`: 50, `dwellS`: 60, `minGoodFixes`: 2 consecutive.
- Only the `current` stop is auto-detected.

---

## 6. Media pipeline contract (API and media worker)

The worker (`apps/media-worker`) consumes Redis Stream `media:jobs` (consumer group `media-workers`).

### 6.1 Job message
Matches `packages/contracts/media/job.schema.json`:
```json
{
  "uploadId": "uuid",
  "purpose": "review_photo",
  "bucket": "travelbuddy-media",
  "rawKey": "uploads/raw/{uploadId}",
  "declaredContentType": "image/jpeg",
  "declaredSizeBytes": 2345678,
  "attempt": 1
}
```
Worker uses `XREADGROUP`, `XACK` after callback succeeds, `XAUTOCLAIM` after 2 min idle, and moves to `media:dead` after 3 failed attempts.

### 6.2 Processing rules (NFR-008)
1. Download `rawKey`. Reject `too_large` if real size exceeds 8 MB (`review_photo`) or 5 MB (`profile_image`).
2. Verify magic bytes (JPEG, PNG, WebP) match `declaredContentType`; else reject `unsupported_type`.
3. Decode with decompression-bomb limits (max 8000 × 8000 px, 40 MP); else reject `corrupt`.
4. Apply EXIF orientation and **strip all metadata, including EXIF GPS**.
5. Malware/safety scan; reject `unsafe` on hit.
6. Generate WebP variants (never upscale):
   - If `purpose === "review_photo"`: `thumb` (320 px wide), `medium` (960 px wide), `large` (1920 px longest side) -> keys `photos/{uploadId}/{variant}.webp`.
   - If `purpose === "profile_image"`: center-cropped square `thumb` (64 × 64 px) and `medium` (256 × 256 px) -> keys `avatars/{uploadId}/{variant}.webp`.
7. Delete `rawKey` after success or rejection.

### 6.3 Result callback & CDN URLs
- Worker calls `POST /internal/v1/media/results`.
- Review photo CDN URLs: `{CDN_BASE_URL}/photos/{uploadId}/{thumb|medium|large}.webp`.
- Profile image CDN URL: `{CDN_BASE_URL}/avatars/{uploadId}/medium.webp` (and `thumb.webp` for small icons).

---

## 7. Internal endpoints

#### POST `/internal/v1/media/results`
- Auth: Internal (`Authorization: Bearer <MEDIA_SERVICE_TOKEN>`, constant-time compare).
- Body: `{ uploadId, status: "ready" | "rejected", rejectionReason?, width?, height?, variants? }`.
- `204` (idempotent). Updates `media_uploads.status`; makes attached review photos or user `avatarUrl` visible when `ready`.
- Errors: `401 unauthorized`, `404 not_found`, `409 invalid_state`.

---

## 8. Error catalog

| HTTP | `code` | Meaning |
| --- | --- | --- |
| 400 | `validation_failed` | Schema or range violation. Includes `errors[]`. |
| 400 | `invalid_bbox` | Bounding box malformed or too large |
| 401 | `unauthorized` | Missing or invalid access token |
| 401 | `token_expired` | Access token expired |
| 401 | `invalid_credentials` | Wrong email or password |
| 401 | `invalid_google_token` | Google ID token failed verification |
| 401 | `invalid_refresh_token` | Missing, expired, or revoked refresh token |
| 401 | `token_reuse_detected` | Rotated refresh token reused; family revoked |
| 403 | `forbidden` | Authenticated but not allowed |
| 404 | `not_found` | Resource missing, inactive, or not owned by caller |
| 409 | `email_taken` | Email already registered |
| 409 | `username_taken` | Username already taken |
| 409 | `no_password_set` | Password change on a Google-only account |
| 409 | `review_exists` | User already reviewed this place |
| 409 | `already_reported` | Content already reported by this user |
| 409 | `itinerary_limit_reached` | Saved itinerary cap reached |
| 409 | `itinerary_in_active_trip` | Itinerary used by an active trip |
| 409 | `trip_already_active` | User already has an active live trip |
| 409 | `trip_not_active` | Trip ended |
| 409 | `trip_still_active` | Cannot delete an active trip |
| 409 | `invalid_transition` | Stop transition not allowed |
| 409 | `version_conflict` | Stale `If-Match` or `expectedVersion`. Includes `latest`. |
| 409 | `upload_not_found_in_storage` | `complete` called before upload |
| 409 | `invalid_state` | Internal callback for an upload in the wrong state |
| 413 | `payload_too_large` | File over size limit (8 MB review / 5 MB profile) |
| 415 | `unsupported_media_type` | Not JPEG, PNG, or WebP |
| 422 | `outside_service_area` | Start location outside Goa bounds |
| 422 | `invalid_pick` | Group or interest unknown, or interest not in group |
| 422 | `invalid_place` | Place missing or inactive |
| 422 | `invalid_day` | `dayNo` not in itinerary |
| 422 | `invalid_upload` | Upload not owned, wrong purpose, already attached, or not completed |
| 422 | `photo_limit_exceeded` | More than 5 photos on a review |
| 422 | `no_candidates` | No places match inside radius |
| 428 | `precondition_required` | `If-Match` header missing |
| 429 | `rate_limited` | Too many requests |
| 500 | `internal_error` | Unexpected failure |
| 503 | `service_unavailable` | Readiness failure |

---

## 9. Database notes

- `users`: add `username TEXT NOT NULL UNIQUE` (stored lowercase, check `username ~ '^[a-z0-9_]{3,30}$'`), `avatar_upload_id UUID NULL REFERENCES media_uploads(id) ON DELETE SET NULL`. Drop `role`.
- `media_uploads`: `purpose TEXT NOT NULL CHECK (purpose IN ('review_photo', 'profile_image'))`.
- `places.geom geography(Point,4326)` with GiST index; `categories.path ltree` with GiST index.
- Partial unique index on `live_trips`: `UNIQUE (user_id) WHERE status = 'active'`.

---

## 10. Fastify implementation notes

- Fastify 5 with `fastify-type-provider-typebox` and `@fastify/websocket`.
- Registration order: `@fastify/helmet`, `@fastify/cors`, `@fastify/cookie`, `@fastify/rate-limit`, `@fastify/websocket`, error handler, db, redis, auth, storage, routing, then modules.
- `app.ts` exports `buildApp(opts)` so tests run with `app.inject()` (and `ws` client against an ephemeral port for WebSocket tests).
- Pure modules (`engine/`, `detector.ts`, `state-machine.ts`) have zero I/O.

---

## 11. Assumptions to confirm

1. One active live trip per user, covering one itinerary day.
2. Google sign-in uses ID token flow and auto-generates a unique username on first sign-in.
3. Native WebSockets (`@fastify/websocket`) with first-message ticket auth and REST fallback (replaces Socket.IO).
4. Profile images use the same S3 + Redis Streams media worker pipeline (5 MB limit, 64×64 & 256×256 square WebP).
5. Live trip concurrency uses trip-level `version`.
6. One review per user per place; 5 photos per review (8 MB max).
7. `visited` stops cannot be undone in this release.
8. Itinerary caps: 14 days, 8 stops/day, 50 saved itineraries/user.