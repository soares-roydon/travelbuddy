---
trigger: glob
globs:
  - "apps/api/src/modules/live-trips/**"
  - "apps/api/src/modules/alternatives/**"
  - "apps/api/test/live-trips/**"
---
# Live Trips & Alternatives Module Rules

- **Spec source:** `docs/travelbuddy-api-spec-v1.1.md` (Sections 2.9, 4.6, 5, 5.4) and `docs/TravelBuddy-SRS-v1.2.md` (`FR-061`–`FR-083`, `FR-096`–`FR-098`, `BR-011`–`BR-014`, `BR-017`, `BR-019`, `NFR-030`–`NFR-032`, `AC-011`–`AC-015`, `AC-022`, `AC-023`).
- **CRITICAL PRIVACY RULE (`BR-019`, `NFR-012`, `NFR-031`):**
  - Live location (`SessionState.lastFix`) lives ONLY in Node process memory.
  - NEVER write coordinates to Postgres, Redis, queues, pino logs, metrics, or error reports.
  - Discard `lastFix` on disconnect, trip end, or after 2 minutes idle (30 s sweep timer).
- **Native WebSocket protocol (`@fastify/websocket` — NOT Socket.IO):**
  - Endpoint: `GET /v1/live-trips/{tripId}/ws`.
  - Auth: Client sends `{ "type": "auth", "ticket": "<ticket>" }` as the first frame (never in URL/query). Consume single-use ticket via Redis `GETDEL`; close with `4001` if invalid/expired.
  - Supersede older connections for the same trip with close code `4002`; idle timeout (15 min) with `4003`; trip ended with `4000`.
- **State machine & detector:**
  - Keep `detector.ts` and `state-machine.ts` pure (no I/O).
  - Enforce invariants inside a transaction with `SELECT ... FOR UPDATE` on `live_trips`. Increment `live_trips.version` on every change; reject stale `expectedVersion` with `409 version_conflict` + `latest`.
  - Auto-detection applies ONLY to the `current` stop (drop fixes with `accuracyM > 50`; require `minGoodFixes >= 2` and `dwellS >= 60`).
