---
trigger: glob
globs:
  - "apps/api/src/modules/identity/**"
  - "apps/api/test/identity/**"
---
# Identity Module Rules

- **Spec source:** `docs/travelbuddy-api-spec-v1.1.md` (Sections 2.4, 4.2, 8, 9) and `docs/TravelBuddy-SRS-v1.2.md` (`FR-001`–`FR-007`, `FR-104`–`FR-106`, `NFR-005`–`NFR-009`, `AC-001`, `AC-020`, `AC-025`).
- **User fields:** Every `User` has a unique, case-insensitive `username` (3–30 chars, `[a-z0-9_]`), `displayName`, and nullable `avatarUrl` (resolved from `media_uploads` when `status = 'ready'`). Return `409 username_taken` on collision.
- **Auth invariants:**
  - Hash passwords with Argon2id. Return `401 invalid_credentials` identically for unknown email and wrong password.
  - Access JWT: 15 min (`sub`, `iat`, `exp`). Refresh token: 30-day opaque rotating token stored hashed in `refresh_tokens` (`tb_refresh` httpOnly, Secure, SameSite=Lax cookie, path `/v1/auth`).
  - Reusing a rotated refresh token revokes the entire token family and returns `401 token_reuse_detected`.
  - Google sign-in verifies ID token signature, `aud`, `iss`, `exp`, and `email_verified`.
- **Account deletion (`DELETE /v1/me`):** Delete user, itineraries, trips, sessions, and reviews, and recompute affected place rating aggregates in the same DB transaction.
