# TravelBuddy Web Frontend Specification (`apps/web`)

Status: Redesign Spec (v2.0) · Derived from `docs/TravelBuddy-SRS-v1.2.md`, `docs/travelbuddy-api-spec-v1.1.md`, `packages/contracts/src/index.ts`, and `docs/designs/travelbuddy-redesign.html`.

---

## 1. Architecture & Route Map

All pages run inside a mobile-first shell (`max-w-[430px] mx-auto min-h-dvh` on desktop, full-bleed on mobile) using the `Schibsted Grotesk` beach-glare light-first design system (`docs/designs/travelbuddy-redesign.html`). Bottom tab navigation (`Explore`, `Plan`, `Trips`, `Profile`) renders on the top-level `(tabs)` routes (`/explore`, `/plan`, `/trips`, `/trips/[id]`, `/profile`); focused sub-flows (`/login`, `/register`, `/places/*`, `/itineraries/*`, `/trips/[id]/live`, `/profile/edit`, `/profile/password`, `/profile/delete`) use dedicated headers/footers.

### 1.1 Feature Slices & App Router Ownership

| Feature Slice | Rule Glob Owner | App Router Routes | Feature Modules | Design Reference |
| --- | --- | --- | --- | --- |
| **Auth & Profile** | `.agents/rules/web-auth-profile.md` | `/login` (`(auth)/login`), `/register` (`(auth)/register`), `/profile` (`(tabs)/profile`), `/profile/edit` (`(tabs)/profile/edit`), `/profile/password` (`(tabs)/profile/password`), `/profile/delete` (`(tabs)/profile/delete`) | `src/features/auth/*`, `src/features/profile/*` | `docs/designs/travelbuddy-redesign.html` (§5) |
| **Discover & Reviews** | `.agents/rules/web-discover.md` | `/` (redirects to `/explore`), `/explore` (`(tabs)/explore`), `/places/[placeId]` (`places/[placeId]`), `/places/[placeId]/review` (`places/[placeId]/review`) | `src/features/discover/*`, `src/features/reviews/*` | `docs/designs/travelbuddy-redesign.html` (§1) |
| **Plan & Trips** | `.agents/rules/web-plan-trips.md` | `/plan` (`(tabs)/plan`), `/itineraries/draft` (`itineraries/draft`), `/itineraries/[id]` (`itineraries/[id]`), `/itineraries/[id]/edit` (`itineraries/[id]/edit`), `/trips` (`(tabs)/trips`), `/trips/[id]` (`(tabs)/trips/[id]` completed history detail) | `src/features/planner/*`, `src/features/trips/*` | `docs/designs/travelbuddy-redesign.html` (§2, §3) |
| **Live Trip** | `.agents/rules/web-live-trip.md` | `/trips/[id]/live` (`trips/[id]/live`) | `src/features/live-trip/*` | `docs/designs/travelbuddy-redesign.html` (§4) |

---

## 2. Full Endpoint, WebSocket & Requirement Traceability Matrix

### 2.1 Auth & Profile (`auth-profile`)

| API / Protocol | Route / Hook | SRS IDs | Behavior & Contract Notes |
| --- | --- | --- | --- |
| `POST /v1/auth/register` | `/register` | FR-001, FR-104, NFR-005, AC-001, AC-025 | Google sign-up first, followed by email/password registration (10–128 chars password, lowercase `^[a-z0-9_]{3,30}$` username, displayName 1–50). Sets `tb_refresh` cookie (`credentials: 'include'`), stores `accessToken` in memory. Profile photo upload happens later in `/profile/edit`. |
| `POST /v1/auth/login` | `/login` | FR-002, NFR-005, AC-001 | Email + password sign-in (`401 invalid_credentials` shown generically). Sets `tb_refresh` cookie + in-memory `accessToken`. |
| `POST /v1/auth/google` | `/login`, `/register` | FR-003, FR-104, AC-001 | Google Identity Services ID token flow (`idToken` body). Auto-generates unique username on first sign-in (`401 invalid_google_token` handled). |
| `POST /v1/auth/refresh` | `src/lib/api.ts` | §2.4, NFR-006 | Single-flight refresh on boot and on `401` (`token_expired`/`unauthorized`). On `401 invalid_refresh_token` or `token_reuse_detected`, clears session and redirects to `/login`. |
| `POST /v1/auth/logout` | `/profile` | FR-005, AC-001 | Revokes refresh token family, clears `tb_refresh` cookie, clears in-memory `accessToken`, routes to `/login`. |
| `GET /v1/me` | `/profile`, `/profile/edit` | FR-006, FR-104, FR-105, AC-020, AC-025 | Loads current `User` (`id`, `email`, `username`, `displayName`, `avatarUrl`, `providers`, `createdAt`). |
| `PATCH /v1/me` | `/profile/edit`, `/register` | FR-006, FR-104, FR-105, FR-106, AC-025 | Updates `displayName`, `username`, `avatarUploadId` (`UUID | null`). Handles `409 username_taken` and `422 invalid_upload`. |
| `POST /v1/me/password` | `/profile/password` | FR-006, NFR-005, NFR-007 | Password change (`currentPassword`, `newPassword` 10–128). Hidden/disabled or handles `409 no_password_set` for Google-only accounts (`!user.providers.includes('password')`). |
| `DELETE /v1/me` | `/profile/delete` | FR-006, FR-007, NFR-007 | Account deletion with password confirmation if `providers.includes('password')`. Clears session & routes to `/login`. |
| `GET /v1/live-trips` | `/profile` | FR-072, BR-019 | Populates profile stats & Trip history (statuses, counts, timestamps only — never coordinates). |
| `GET /v1/me/reviews` | `/profile` | FR-007, FR-088, FR-106 | Paginated list of user's own reviews with quick navigation to place / edit / delete. |
| Media Upload Pipeline (§4.8) | `/register`, `/profile/edit` | FR-105, NFR-008, AC-025 | `purpose: 'profile_image'`, max 5 MB (`image/jpeg`, `image/png`, `image/webp`) via `src/lib/media.ts`. |

### 2.2 Discover & Reviews (`discover`)

| API / Protocol | Route / Hook | SRS IDs | Behavior & Contract Notes |
| --- | --- | --- | --- |
| `GET /v1/taxonomy` | `/explore` | FR-017..022, FR-099, AC-004 | Loads broad groups for filter chips (cacheable `max-age=3600` + ETag). |
| `GET /v1/places/markers` | `/explore` (Map) | FR-052, FR-053, FR-058, FR-059 | Fetches lightweight `PlaceMarker[]` for visible MapLibre `bbox` (`west,south,east,north`) and optional `groupId`. Handles `400 invalid_bbox`. |
| `GET /v1/places` | `/explore` (List/Search) | FR-008..016, FR-059, FR-060, AC-002 | Cursor-paginated `Page<PlaceSummary>` (including `openingHours`) filtered by `q`, `near` + `radiusM`, `bbox`, `groupId`, `interestId`. Displays merged UI rating and live open/closed status. |
| `GET /v1/places/{placeId}` | `/places/[placeId]` | FR-011..013, FR-092..094, AC-002, AC-003, AC-018 | Renders place metadata, opening hours, categories, merged rating summary card, and initial ready photos. |
| `GET /v1/places/{placeId}/photos` | `/places/[placeId]` | FR-089 | Cursor-paginated full photo gallery (`Page<Photo>`). |
| `GET /v1/places/{placeId}/reviews` | `/places/[placeId]` | FR-088, FR-094, FR-106, AC-018 | Cursor-paginated `Page<Review>` showing other travelers' reviews (`!isMine`) with author `displayName`, `@username`, `avatarUrl`, and report controls; own review management lives in `/profile`. |
| `POST /v1/places/{placeId}/reviews` | `/places/[placeId]/review` | FR-084..087, FR-092, FR-093, AC-016, AC-017 | Creates 1–5 star review with optional text (max 2000) & up to 5 `photoUploadIds` (`Idempotency-Key` header). Handles `409 review_exists`, `422 invalid_upload`. |
| `PATCH /v1/reviews/{reviewId}` | `/places/[placeId]/review` | FR-090, FR-095, BR-015, AC-016, AC-020 | Edits own review (`rating`, `body`, `addPhotoUploadIds`, `removePhotoIds`). Handles `403 forbidden`, `422 photo_limit_exceeded`. |
| `DELETE /v1/reviews/{reviewId}` | `/places/[placeId]` | FR-091, FR-095, BR-015, AC-016, AC-020 | Deletes own review with confirmation. Handles `403 forbidden`. |
| `POST /v1/reviews/{reviewId}/report` | `/places/[placeId]` | OI-010, API §4.7 | Reports another user's review (`spam` \| `abusive` \| `inappropriate_photo` \| `other`, optional `details`). Handles `409 already_reported`. |
| `GET /v1/itineraries` + `PUT /v1/itineraries/{id}` | `/places/[placeId]` | FR-045 | Supports `Add to trip` CTA by picking a saved itinerary & day and appending `placeId` with `If-Match`. |
| Media Upload Pipeline (§4.8) | `/places/[placeId]/review` | FR-087, NFR-008, AC-017 | `purpose: 'review_photo'`, max 8 MB, max 5 photos per review via `src/lib/media.ts`. |

### 2.3 Plan & Trips (`plan-trips`)

| API / Protocol | Route / Hook | SRS IDs | Behavior & Contract Notes |
| --- | --- | --- | --- |
| `GET /v1/taxonomy` | `/plan` | FR-017..022, FR-099, FR-100, BR-020, AC-004 | Step 2 shows broad groups first, revealing only interests inside checked groups; empty-interest group shows FR-100 filler notice. |
| `POST /v1/itineraries/generate` | `/plan` → `/itineraries/draft` | FR-026..040, FR-100..103, BR-001..010, AC-005..009, AC-021, AC-024 | Auth required (BR-001). Sends `{ start, startDate, days (1..14), radiusM (1000..100000), picks, stopsPerDay? (3..5) }`. Renders warnings (`routing_estimated`, `fewer_places_than_requested`, `group_only_fillers_used`, `outside_opening_hours`) and stop `reason` chips (`interest`, `all_in_group`, `group_only`, `manual`). Handles `422 outside_service_area`, `422 no_candidates`, `422 invalid_pick`, `429 rate_limited`. |
| `POST /v1/routes/directions` | `/itineraries/draft` | FR-037, FR-051, NFR-014 | Optional leg polyline preview for unsaved draft legs before saving. |
| `POST /v1/itineraries` | `/itineraries/draft` | FR-041, FR-042, FR-102, AC-010 | Saves draft (`Idempotency-Key` header). Handles `409 itinerary_limit_reached` (max 50), `422 invalid_place`. |
| `GET /v1/itineraries` | `/trips` | FR-043, FR-102, AC-010 | Cursor-paginated saved itineraries (`Planned` tab). |
| `GET /v1/itineraries/{itineraryId}` | `/itineraries/[id]`, `/itineraries/[id]/edit` | FR-043, AC-010 | Loads itinerary + `version` (`ETag`). |
| `GET /v1/itineraries/{itineraryId}/routes` | `/itineraries/[id]` | FR-050, FR-051, FR-055, NFR-014 | Renders per-day route polylines on MapLibre and labels `source === 'estimated'` legs distinctly (BR-009). |
| `PUT /v1/itineraries/{itineraryId}` | `/itineraries/[id]/edit` | FR-044..048, AC-010 | Full replacement with `If-Match: <version>` committed on explicit `Save changes` (with `Cancel` discarding local edits). Supports drag/button reorder, remove stop, and add place (`GET /v1/places`). Handles `409 version_conflict` (refresh latest) and `428 precondition_required`. |
| `PATCH /v1/itineraries/{itineraryId}` | `/itineraries/[id]`, `/itineraries/[id]/edit` | FR-044 | Updates `title` without bumping `version`. |
| `DELETE /v1/itineraries/{itineraryId}` | `/trips` | FR-049, AC-010 | Deletes itinerary from the Trips `⋮` menu; handles `409 itinerary_in_active_trip`. |
| `POST /v1/live-trips` | `/trips`, `/itineraries/[id]` | FR-061, AC-011 | Starts live trip for chosen `dayNo` (`Idempotency-Key`). Handles `409 trip_already_active` (offers jump to `activeTripId`) and `422 invalid_day`. |
| `GET /v1/live-trips/active` | `/trips` | FR-064, FR-065 | Displays `Live now` card with progress bar & `Resume live trip` CTA. |
| `GET /v1/live-trips` | `/trips` (`Completed` tab) | FR-072, OI-015, BR-019 | Cursor-paginated ended live trips (statuses & visit counts only). |
| `GET /v1/live-trips/{tripId}` | `/trips/[id]` | FR-072, OI-015 | Completed trip detail (stop statuses & `visitedAt` timestamps only, zero coordinates). |
| `DELETE /v1/live-trips/{tripId}` | `/trips`, `/trips/[id]` | OI-015, API §4.6 | Deletes ended live trip record (`409 trip_still_active` handled). |

### 2.4 Live Trip & WebSocket (`live-trip`)

| API / Protocol | Route / Hook | SRS IDs | Behavior & Contract Notes |
| --- | --- | --- | --- |
| `GET /v1/live-trips/{tripId}` | `/trips/[id]/live` | FR-064, FR-065, FR-096 | Initial hydration and REST state resync on reconnect. |
| `GET /v1/live-trips/{tripId}/routes` | `/trips/[id]/live` | FR-055, FR-082, NFR-014 | Fetches remaining unresolved leg polylines (`geometry` decoded for MapLibre; `estimated` legs rendered dashed). |
| `POST /v1/live-trips/{tripId}/ws-ticket` | `/trips/[id]/live` | §5.1, FR-096 | Mints single-use 30s ticket (`wsPath`). Never placed in URL/query string. |
| `WS /v1/live-trips/{tripId}/ws` | `/trips/[id]/live` | FR-062, FR-096, FR-097, NFR-030..032, AC-022, AC-023 | Native `WebSocket` (`wss://` or `ws://` in local dev). First frame within 5s: `{ type: 'auth', payload: { ticket } }`. `ping` every 25s. `position` throttled ~10s while sharing is active & `accuracyM <= 50`. Exponential backoff reconnect: `1s, 2s, 5s, 10s` (cap `10s`). |
| WS `trip.state` / `arrival.detected` | `/trips/[id]/live` | FR-066..068, AC-012 | Updates trip state; `arrival.detected` renders toast with `Undo` (sending `stop.mark` back to `upcoming` — note: backend rejects `visited -> upcoming` with `409 invalid_transition` per API §5.4/§11.7, so UI displays the server error gracefully or restricts undo if server enforces `visited` finality). |
| WS `stop.mark` / `PATCH /v1/live-trips/{tripId}/stops/{stopId}` | `/trips/[id]/live` | FR-069, FR-070, FR-096, BR-011, BR-013, AC-013, AC-023 | Sends `expectedVersion` + `idempotencyKey`. Uses WS when connected, falls back seamlessly to REST `PATCH` when WS is down. Reconciles `version_conflict` using `latest`. |
| WS `alternatives.request` / `POST /v1/live-trips/{tripId}/alternatives/search` | `/trips/[id]/live` | FR-074..079, FR-083, FR-098, BR-014, AC-014 | Uses WS `alternatives.request` when live GPS fix is active; falls back to REST `POST .../alternatives/search` with map-picked `origin` (FR-098) when GPS is denied/unavailable (`no_position`) or WS is disconnected. Hides visited places by default (BR-014) and lets user filter by `Matches my interests` vs `Same groups`. |
| `POST /v1/live-trips/{tripId}/alternatives/apply` | `/trips/[id]/live` | FR-080..082, BR-017, AC-015 | Applies `replace` or `add` with `expectedVersion` & `Idempotency-Key`, then refreshes `/routes`. Does not alter saved itinerary. |
| `POST /v1/live-trips/{tripId}/end` | `/trips/[id]/live` | FR-071, FR-097 | Ends trip, stops GPS watch, closes WS, clears transient position state, navigates to `/trips` or summary. |
| WS `session.closed` & Close Codes | `/trips/[id]/live` | §5.1, §5.2 | `1000` (`trip_ended`), `4401` (re-mint ticket & reconnect), `4404` (trip ended/missing), `4408` (`idle_timeout`), `4409` (`superseded` — show banner, do not fight newer tab). |

---

## 3. Explicit Spec & Design Gap Audit (`docs/designs/*.html` vs API Spec / SRS)

The static HTML prototypes in `docs/designs/*.html` illustrate the happy-path mobile layouts but omit or only partially depict the following required behaviors and edge states. Every feature implementation MUST cover all items below:

### 3.1 Cross-Cutting & Infrastructure Gaps
1. **Access JWT (15-min) + Rotating `tb_refresh` Cookie Lifecycle (§2.4):** Not shown in HTML. App must hydrate session on boot via `POST /v1/auth/refresh`, keep `accessToken` in memory (never `localStorage`), deduplicate concurrent `401` refreshes so rotating tokens never trigger `401 token_reuse_detected`, and route to `/login` when refresh fails.
2. **Error Catalog & Rate Limits (§2.5, §2.8, §8):** HTML shows only one username-taken error. All screens must normalize RFC 9457 `ProblemDetails` (`code` branching, `validation_failed` field `errors[]`, `429 rate_limited` retry guidance, `500`/`503` fallback).
3. **Pagination, Loading & Empty States (§2.6, NFR-022):** HTML shows fixed 1–3 item lists. All cursor-paginated endpoints (`/v1/places`, `/v1/places/{id}/reviews`, `/v1/places/{id}/photos`, `/v1/me/reviews`, `/v1/itineraries`, `/v1/live-trips`) require loading skeletons, empty states, and "Load more" / infinite scroll using `nextCursor`.
4. **Live MapLibre Rendering vs Static SVG (`goa-map`):** HTML uses a static SVG map. Production uses `MapView` (`maplibre-gl` + `react-map-gl/maplibre`) with `NEXT_PUBLIC_MAP_STYLE_URL`, real pan/zoom `bbox` queries, GeoJSON route polylines (distinguishing `road` vs `estimated`), and graceful fallback if map tiles fail (AC-019).
5. **Client Privacy & Coordinate Hygiene (BR-019, NFR-012, NFR-031, NFR-032):** Live GPS fixes must stay purely in transient React/hook state, never written to `localStorage`, `sessionStorage`, URLs/query strings, or client logs, and cleared immediately on `Stop`, disconnect, or trip end.

### 3.2 Auth & Profile Gaps (`docs/designs/auth-profile.html`)
1. **No `DELETE /v1/me` Account Deletion UI:** API §4.2 supports full account deletion (`{ password? }`). Must provide `/profile/delete` (linked from `/profile` or `/profile/edit`) with password prompt for password accounts and confirmation dialog.
2. **No `POST /v1/me/password` Change Password UI:** API §4.2 supports changing password (`currentPassword`, `newPassword`) while handling `409 no_password_set` for Google-only accounts.
3. **No Username Availability Check Endpoint in API:** `auth-profile.html` shows live `@roydon is available` and username suggestions on `Edit profile`. Because the API has no `GET /v1/auth/username-available` endpoint, the UI must validate format (`^[a-z0-9_]{3,30}$`) client-side and handle `409 username_taken` on submit (`POST /v1/auth/register` or `PATCH /v1/me`) with client-generated suggestions.
4. **Profile Photo Presigned Upload & Async Processing (`§4.8`, FR-105):** HTML omits upload progress, `processing` polling (`GET /v1/media/uploads/{uploadId}`), and `rejected` reasons (`unsupported_type`, `too_large`, `corrupt`, `unsafe`), plus the 5 MB limit enforcement before upload.
5. **Profile Lists & Navigation:** HTML shows static summaries for `Trip history` and `Your reviews` without pagination, delete/edit review shortcuts, or deep links to `/trips/[id]` and `/places/[placeId]`.
6. **Password Constraints & Auth Validation:** Minimum 10 characters (max 128) per `RegisterBodySchema` and `ChangePasswordBodySchema`, plus `409 email_taken` and `401 invalid_google_token` error states.

### 3.3 Discover & Reviews Gaps (`docs/designs/discover.html`)
1. **Place Details Bookmark / `Add to trip` Flow:** HTML shows bookmark icon and `Add to trip` footer button without target UI. Must open an itinerary/day picker sheet calling `GET /v1/itineraries` and `PUT /v1/itineraries/{id}` (or prompt sign-in if unauthenticated).
2. **Review Sorting, Pagination, & `isMine` States:** HTML omits `sort` selector (`recent` \| `rating_desc` \| `rating_asc`), cursor pagination, empty reviews state, and hiding/disabling duplicate review creation when user already has a review (`409 review_exists` → switch to Edit mode).
3. **Review Edit, Delete & Report Flows (`FR-090`, `FR-091`, `API §4.7`):** HTML shows `Edit`, `Delete`, and flag icon buttons without confirmation dialogs, edit pre-fill (`PATCH /v1/reviews/{reviewId}` with `addPhotoUploadIds` / `removePhotoIds` and `422 photo_limit_exceeded`), or the report sheet (`POST /v1/reviews/{reviewId}/report` with reason enum + details + `409 already_reported`).
4. **Review Photo Upload Pipeline (`§4.8`, NFR-008):** HTML shows 3 thumbnails without presigned upload progress, `/complete`, polling for `processing` → `ready`/`rejected`, or character limit discrepancy (HTML says `60 / 1000`, whereas `packages/contracts` `CreateReviewBodySchema` allows `maxLength: 2000` — follow contract `2000`).
5. **Photo Gallery & Lightbox + Place Error/Empty States:** `GET /v1/places/{placeId}/photos` pagination, `404 not_found` for inactive places, and `400 invalid_bbox` handling on map pan.
6. **Map/List Toggle & Search Controls:** HTML shows Map/List segmented toggle and `Near Candolim` header without search input wiring (`q`), GPS locate button permission denial handling, or clearing filters.

### 3.4 Plan & Trips Gaps (`docs/designs/plan-trips.html`)
1. **Map Start Point Picker & Goa Bounds (`FR-026`, `422 outside_service_area`):** HTML shows static Panaji card; implementation needs interactive MapLibre pin/search start picker, optional `label`, GPS fallback, and clear error feedback for `422 outside_service_area` and `422 no_candidates`.
2. **Planner Range & Validation Alignment:** `GenerateItineraryBodySchema` allows `days: 1..14`, `radiusM: 1000..100000` (1–100 km, whereas HTML slider shows `5..60 km` — support full `1..100 km` or clearly bounded range within `1000..100000 m`), and `stopsPerDay?: 3..5` (missing from HTML Step 1/2; expose `3..5` stops/day selector defaulting to `4`).
3. **Generation Warnings (`WarningSchema`):** HTML shows no warning banners for `routing_estimated`, `fewer_places_than_requested`, `group_only_fillers_used`, or `outside_opening_hours` returned in `ItineraryDraft.warnings`.
4. **Itinerary Title Editing (`PATCH /v1/itineraries/{id}`):** Draft and Edit screens omit the inline title input (`maxLength: 80`) before/after saving.
5. **Edit Mode Concrete Sub-Flows (`FR-044..049`):** HTML shows buttons for `Add a place to Day 1`, `Move a stop to another day`, and `Delete itinerary`, but not the place-search modal (`GET /v1/places`), day-transfer picker (respecting 1..8 stops/day), `If-Match` `409 version_conflict` resolution modal, `409 itinerary_in_active_trip` guard on delete, or `409 itinerary_limit_reached` (50 cap) on save.
6. **Completed Trips Tab, Multi-Day Start Selector & Trip Deletion (`FR-072`, `OI-015`):** HTML shows `Completed` segment tab unselected and no screen for completed trip list, completed trip detail (`GET /v1/live-trips/{tripId}`), deleting an ended trip (`DELETE /v1/live-trips/{tripId}`), choosing `dayNo` when starting a multi-day itinerary (`POST /v1/live-trips`), or handling `409 trip_already_active`.

### 3.5 Live Trip Gaps (`docs/designs/live-trip.html`)
1. **First-Message WS Ticket Auth & Lifecycle (`§5.1`, `§5.2`):** HTML shows connected/reconnecting states only; implementation must mint `POST /v1/live-trips/{tripId}/ws-ticket`, send `{ type: 'auth', payload: { ticket } }` within 5s (never in URL), run 25s `ping`/`pong` heartbeat, handle `4401`/`4404`/`4408`/`4409` + `session.closed`, and reconnect with `1s, 2s, 5s, 10s` backoff while keeping REST controls usable (FR-096).
2. **Accuracy Filtering & Location Sharing Controls (`§5.2`, §4.1):** Client must attach `accuracyM` & UTC `ts`, warn/skip low-accuracy fixes (`accuracyM > 50`), and immediately pause geolocation + clear transient coordinates when user taps `Stop` (`Sharing location | Stop`).
3. **`visited` Finality vs `Undo` Toast (`§5.4`, `§11.7`):** HTML shows an `Undo` button on the arrival toast (`Arrived at Fort Aguada. Marked visited at 11:18. Undo`). Per API §5.4 and §11.7 (`visited -> anything` returns `409 invalid_transition`), once a stop is `visited` it cannot be reverted to `upcoming` in this release. Either omit `Undo` on `visited` toasts or display a clear message if reverted/blocked; `skipped -> upcoming` IS allowed and can offer `Undo`.
4. **Completed / All-Stops-Resolved & End Trip Confirmation (`§5.4`, `FR-071`):** HTML omits the `allStopsResolved === true` banner prompting the user to end the trip, and the `End trip` confirmation dialog (`POST /v1/live-trips/{tripId}/end`).
5. **Alternatives Empty / Error / Version Conflict States:** HTML omits `no_position` / `service_unavailable` WS fallback handling, empty alternatives state, `409 version_conflict` reconciliation (`latest`), and `ApplyAlternativeBody` (`replace` vs `add`) loading/error feedback.
6. **Non-Blocking Map/Routing Fallback (`NFR-014`, `AC-019`):** Must handle `GET /v1/live-trips/{tripId}/routes` returning `geometry: null` (`source: 'estimated'`) by drawing dashed straight-line segments or continuing without blocking stop controls.
