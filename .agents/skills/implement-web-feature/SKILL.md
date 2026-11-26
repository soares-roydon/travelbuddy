---
name: implement-web-feature
description: Implements a scoped Next.js + MapLibre feature in apps/web using Spec-Driven Development from docs/designs/<feature>.html, apps/web/SPEC.md, and @travelbuddy/contracts.
---
# Implement Web Feature (SDD Workflow)

Follow these steps in order. Do not skip steps.

1. **Read the spec & design slice first:** Open ONLY your feature's `docs/designs/<feature>.html`, your section of `apps/web/SPEC.md`, and the relevant schemas in `packages/contracts/src/index.ts`.
2. **Plan & list gaps before coding:** Produce a concise file-by-file plan listing routes, components, API/WS calls, and any API spec/SRS states (loading, empty, error, auth refresh, pagination, WS reconnect, account deletion) not shown in the HTML slice.
3. **Implement mobile-first UI:** Match `docs/designs/<feature>.html` verbatim (360px baseline inside the shared `max-w-[430px]` shell), using shared primitives from `src/components/ui/*`, `src/components/map/MapView.tsx` (MapLibre), and `src/lib/api.ts`.
4. **Respect write boundaries:** Only create/edit files matching your `.agents/rules/web-*.md` globs. Do NOT modify `src/lib/*`, `src/components/*`, `src/app/globals.css`, or `package.json`.
5. **Write verification tests:** Add Vitest + React Testing Library tests tagged with `FR-xxx` / `BR-xxx` / `AC-xxx` IDs.
6. **Gate completion:** Run `pnpm --filter @travelbuddy/web typecheck && pnpm --filter @travelbuddy/web test`, then run `spec-sync`.
