---
trigger: glob
globs:
  - "apps/web/src/app/(tabs)/plan/**"
  - "apps/web/src/app/(tabs)/trips/**"
  - "apps/web/src/app/itineraries/**"
  - "apps/web/src/features/planner/**"
  - "apps/web/src/features/trips/**"
  - "apps/web/test/planner/**"
  - "apps/web/test/trips/**"
---
# Web Feature: Plan & Trips

- **Visual reference (match verbatim):** `docs/designs/plan-trips.html`
- **Behavioral authority:** `apps/web/SPEC.md` (Planner & Trips section), `docs/travelbuddy-api-spec-v1.1.md`, `packages/contracts/src/index.ts`
- **Scope:** 3-step trip planner (start point on MapLibre, date/days/radius, groups → interests), itinerary draft with road legs & estimated labels, drag-to-reorder edit mode, add/remove/move stops between days, Saved & Completed trips list.
- **Write boundary:** Only create or edit files matching the globs above. Do NOT modify `apps/web/src/lib/*`, `apps/web/src/components/*`, `apps/web/src/app/globals.css`, or `package.json`.
