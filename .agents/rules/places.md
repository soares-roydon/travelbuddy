---
trigger: glob
globs:
  - "apps/api/src/modules/places/**"
  - "apps/api/test/places/**"
---
# Places & Taxonomy Module Rules

- **Spec source:** `docs/travelbuddy-api-spec-v1.1.md` (Sections 2.6, 2.10, 4.3, 9) and `docs/TravelBuddy-SRS-v1.2.md` (`FR-008`–`FR-025`, `FR-052`–`FR-060`, `FR-099`, `AC-002`–`AC-004`).
- **Read-only module:** Never expose write endpoints for places, categories, interests, or external ratings (data is maintained via `db/seed/`).
- **Spatial queries:** Use raw PostGIS SQL on `places.geom` (GiST index): `ST_DWithin` for `near` + `radiusM`, `ST_MakeEnvelope` for `bbox`, and KNN `<->` for distance sorting.
- **Hard rules:**
  - Never return rows where `is_active = false` (`GET /v1/places/{placeId}` returns `404 not_found`).
  - Never mix straight-line and road distances (`BR-009`); `GET /v1/places` returns `straightLineM` only when `near` is provided.
  - Distinguish `rating.travelbuddy` from `rating.external` (`BR-016`).
  - Cache headers: `GET /v1/taxonomy` (`public, max-age=3600` + `ETag`), `GET /v1/places/{id}` (`private, max-age=60` + `ETag`).
