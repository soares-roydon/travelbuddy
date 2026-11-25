---
trigger: glob
globs:
  - "apps/api/src/modules/itineraries/**"
  - "apps/api/src/modules/routes-api/**"
  - "apps/api/src/shared/scorer*"
  - "apps/api/src/shared/routing-adapter*"
  - "apps/api/test/itineraries/**"
---
# Itineraries & Routing Module Rules

- **Spec source:** `docs/travelbuddy-api-spec-v1.1.md` (Sections 2.7, 4.4, 4.5, 10.2) and `docs/TravelBuddy-SRS-v1.2.md` (`FR-026`–`FR-051`, `FR-100`–`FR-103`, `BR-001`–`BR-010`, `AC-005`–`AC-010`, `AC-021`, `AC-024`).
- **Purity:** `modules/itineraries/engine/` must contain pure functions (no DB, Redis, or HTTP I/O) so it can be unit-tested with fixtures.
- **Scoring & constraints:**
  - Read weights from `scoring_config` (starting values: `S = 0.45`, `B = 0.10`). Never hardcode weights.
  - Empty `interestIds` in a `Pick` = any place in that group at 60% of interest weight (`FR-100`).
  - Group-only places fill remaining stops only, capped at 25% of total stops (`FR-101`).
  - Validate `start` against configurable Goa bounds (`422 outside_service_area`).
  - Attach a `StopReason` to every stop (`FR-103`).
- **Concurrency & routing fallback:**
  - `PUT /v1/itineraries/{id}` requires `If-Match: <version>` (`428 precondition_required` if missing, `409 version_conflict` with `latest` on mismatch).
  - Routing failures/timeouts (2 s) are **never** 5xx errors: fall back to straight-line × detour factor (1.4), set `source: "estimated"`, `geometry: null`, and emit `routing_estimated` warning (`NFR-014`).
