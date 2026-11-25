---
name: implement-module
description: Implements a TravelBuddy backend module end-to-end using Spec-Driven Development. Use when building or extending any module under apps/api/src/modules/.
---
# Implement Module (SDD Workflow)

Follow these steps in order. Do not skip steps.

1. **Read the spec first:** Open the relevant sections of `docs/travelbuddy-api-spec-v1.1.md`, `docs/TravelBuddy-SRS-v1.2.md`, and `packages/contracts/src/index.ts`.
2. **Verify contracts:** Confirm all request, response, error, and WebSocket schemas exist in `packages/contracts/src/index.ts`. If anything is missing, stop and ask before inventing fields or error codes.
3. **Plan before coding:** Produce a concise file-by-file plan listing routes, service methods, SQL queries, and test cases (tagged with `FR-xxx` / `AC-xxx` IDs).
4. **Implement strictly by layer:**
   - `repo.ts`: SQL only; map `snake_case` <-> `camelCase`; include `user_id = $1` on user-owned queries.
   - `service.ts`: Business rules, ownership checks, transactions, and typed `AppError(code, status, detail)`.
   - `routes.ts`: Fastify plugin with TypeBox schemas from `@travelbuddy/contracts`, `authenticate` hook where required, and route comments referencing `FR-xxx`.
   - Pure logic (`engine/`, `detector.ts`, `state-machine.ts`): zero I/O.
5. **Write verification tests:**
   - Contract tests in `apps/api/test/<module>/` using `createTestApp()` and `app.inject()` covering happy path, `400 validation_failed`, `401 unauthorized`, and ownership (`403`/`404`).
   - Pure unit tests for any algorithm/state-machine logic.
   - Include `FR-xxx` / `AC-xxx` IDs in `describe`/`it` names.
6. **Gate completion:** Run `pnpm --filter @travelbuddy/contracts build && pnpm --filter @travelbuddy/api test -- test/<module>/`. Do not mark the task done until all tests and TypeScript builds pass.
