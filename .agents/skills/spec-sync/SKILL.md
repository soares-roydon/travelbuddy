---
name: spec-sync
description: Audits implemented code against docs/travelbuddy-api-spec-v1.1.md and docs/TravelBuddy-SRS-v1.2.md at the end of a module session to prevent spec drift.
---
# Spec Sync Audit

Run this before opening a PR for a completed module:

1. Compare every implemented route, HTTP status code, error `code`, and TypeBox schema in the current branch against `docs/travelbuddy-api-spec-v1.1.md`.
2. Check that no undocumented endpoints, fields, or error codes were introduced.
3. Verify that all `FR-xxx`, `BR-xxx`, and `AC-xxx` requirements for the module have corresponding passing tests.
4. If an assumption in Section 12 of the API spec changed during implementation, update `docs/travelbuddy-api-spec-v1.1.md` and `packages/contracts/src/index.ts` in the same commit.
5. Report a short summary: **Matched**, **Deviations Fixed**, and **Open Assumptions**.
