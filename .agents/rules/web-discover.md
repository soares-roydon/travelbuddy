---
trigger: glob
globs:
  - "apps/web/src/app/(tabs)/explore/**"
  - "apps/web/src/app/places/**"
  - "apps/web/src/features/discover/**"
  - "apps/web/src/features/reviews/**"
  - "apps/web/test/discover/**"
  - "apps/web/test/reviews/**"
---
# Web Feature: Discover & Reviews

- **Visual reference (match verbatim):** `docs/designs/discover.html`
- **Behavioral authority:** `apps/web/SPEC.md` (Discover & Reviews section), `docs/travelbuddy-api-spec-v1.1.md`, `packages/contracts/src/index.ts`
- **Scope:** MapLibre Explore map + rating pins, search & category filter chips, Map/List toggle, Place details (separate TravelBuddy vs external ratings), write/edit/delete/report reviews, review photo uploads + polling.
- **Write boundary:** Only create or edit files matching the globs above. Do NOT modify `apps/web/src/lib/*`, `apps/web/src/components/*`, `apps/web/src/app/globals.css`, or `package.json`.
