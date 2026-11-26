---
trigger: glob
globs:
  - "apps/web/src/app/trips/[id]/live/**"
  - "apps/web/src/features/live-trip/**"
  - "apps/web/test/live-trip/**"
---
# Web Feature: Live Trip

- **Visual reference (match verbatim):** `docs/designs/live-trip.html`
- **Behavioral authority:** `apps/web/SPEC.md` (Live Trip & WebSocket section), `docs/travelbuddy-api-spec-v1.1.md`, `packages/contracts/src/index.ts`
- **Scope:** Live MapLibre tracking, WebSocket connection/reconnect/backoff, arrival toast + Undo, location sharing pill + Stop, manual visited/skip/end trip, nearby alternatives (replace/add stop), no-GPS map picker fallback.
- **Write boundary:** Only create or edit files matching the globs above. Do NOT modify `apps/web/src/lib/*`, `apps/web/src/components/*`, `apps/web/src/app/globals.css`, or `package.json`.
