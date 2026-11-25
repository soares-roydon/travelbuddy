---
trigger: glob
globs:
  - "apps/api/src/modules/reviews/**"
  - "apps/api/src/modules/internal/**"
  - "apps/media-worker/**"
  - "apps/api/test/reviews/**"
---
# Reviews & Media Pipeline Module Rules

- **Spec source:** `docs/travelbuddy-api-spec-v1.1.md` (Sections 4.7, 4.8, 6, 7) and `docs/TravelBuddy-SRS-v1.2.md` (`FR-084`–`FR-095`, `FR-105`, `NFR-008`, `BR-015`, `BR-016`, `AC-016`–`AC-018`).
- **Reviews:**
  - One review per user per place (`409 review_exists` with `reviewId`).
  - Only the author can edit or delete (`403 forbidden`, `BR-015`).
  - Recompute `places.tb_rating_avg` and `places.tb_review_count` in the same transaction on create, edit, and delete.
  - Only `ready` photos appear in `Review.photos` and `GET /v1/places/{id}/photos`.
- **Media uploads (`review_photo` & `profile_image`):**
  - Enforce size limits: 8 MB for `review_photo` (max 5 per review), 5 MB for `profile_image`. Allowed MIME types: `image/jpeg`, `image/png`, `image/webp`.
  - Publish jobs to Redis Stream `media:jobs` matching `packages/contracts/media/job.schema.json`.
  - Worker must strip all EXIF metadata (including GPS), validate magic bytes, and call `POST /internal/v1/media/results` with constant-time `MEDIA_SERVICE_TOKEN` verification.
