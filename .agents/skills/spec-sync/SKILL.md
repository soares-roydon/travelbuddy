---
name: spec-sync
description: Audits implemented code against docs/travelbuddy-api-spec-v1.1.md, docs/TravelBuddy-SRS-v1.2.md, and packages/contracts/ at the end of a module session to prevent spec drift.
---
# Spec Sync Audit

Run this before opening a PR for a completed module or service:

1. Compare every implemented contract in the current branch against `docs/travelbuddy-api-spec-v1.1.md` and `packages/contracts/`:
   - For `apps/api/src/modules/*`: routes, HTTP status codes, error `code` values, WebSocket envelopes, and TypeBox schemas.
   - For `apps/media-worker/`: Redis Stream protocol (§6), processing rules (`NFR-008`), `packages/contracts/media/job.schema.json`, and internal callback payload (`InternalMediaResultBodySchema`, §7).
   - For `apps/web/`: Next.js App Router routes and feature slices against `apps/web/SPEC.md`, `@travelbuddy/contracts` schema/type usage (no invented API fields or error codes), gap-audit coverage (auth refresh, account deletion, pagination, loading/empty/error states, presigned media upload + polling, WS ticket auth + reconnect/backoff, NFR-032 no coordinate persistence), and visual fidelity to `docs/designs/<feature>.html`.
2. Check that no undocumented endpoints, fields, message types, rejection reasons, or error codes were introduced.
3. Verify that all `FR-xxx`, `BR-xxx`, `NFR-xxx`, and `AC-xxx` requirements for the module have corresponding passing tests.
4. If an assumption in Section 11 of `docs/travelbuddy-api-spec-v1.1.md` changed during implementation, update `docs/travelbuddy-api-spec-v1.1.md` and `packages/contracts/src/index.ts` in the same commit.
5. Report a short summary: **Matched**, **Deviations Fixed**, and **Open Assumptions**.
