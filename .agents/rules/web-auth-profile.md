---
trigger: glob
globs:
  - "apps/web/src/app/(auth)/**"
  - "apps/web/src/app/(tabs)/profile/**"
  - "apps/web/src/features/auth/**"
  - "apps/web/src/features/profile/**"
  - "apps/web/test/auth/**"
  - "apps/web/test/profile/**"
---
# Web Feature: Auth & Profile

- **Visual reference (match verbatim):** `docs/designs/auth-profile.html`
- **Behavioral authority:** `apps/web/SPEC.md` (Auth & Profile section), `docs/travelbuddy-api-spec-v1.1.md`, `packages/contracts/src/index.ts`
- **Scope:** Sign in, Create account, Google OAuth, live username availability + suggestions, avatar upload/remove, Profile stats/history/reviews, Edit profile, Sign out.
- **Write boundary:** Only create or edit files matching the globs above. Do NOT modify `apps/web/src/lib/*`, `apps/web/src/components/*`, `apps/web/src/app/globals.css`, or `package.json`.
