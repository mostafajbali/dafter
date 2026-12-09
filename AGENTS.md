# Dafter repository instructions

## Scope and approval

- Work on a separate branch or worktree. Present changed files, test results, and remaining issues after each approved phase.
- Preserve existing features, behavior, records, backup compatibility, and the installed PWA entry point. Use synthetic records in tests and screenshots.
- Get separate owner approval before modifying Supabase, the database, or production configuration. Keep development and testing isolated from production.
- Leave changes for review. Publishing and merging require explicit owner approval.
- Keep the current dependency-free frontend. Document a concrete need before introducing a library or framework.

## Project map

| Area | Files |
| --- | --- |
| Static RTL PWA and styling | [index.html](index.html), [style.css](style.css), [manifest.webmanifest](manifest.webmanifest), [sw.js](sw.js) |
| Routes, records, and dashboard | [app.js](app.js) |
| Auth, encrypted sync, and trusted-device storage | [cloud.js](cloud.js), [cloud-device.js](cloud-device.js), [backup.js](backup.js) |
| Backend reference | [Supabase migrations](supabase/migrations), [reminder function](supabase/functions/subscription-reminders/index.ts) |
| Browser checks | [tests/browser.test.cjs](tests/browser.test.cjs), [package.json](package.json) |

The frontend is served directly from the repository files. npm is used for local tests. Service-worker updates and stylesheet URLs must remain compatible with installed clients and offline access.

## Workflow

1. Review the [development workflow](docs/development-workflow.md) and the relevant skill before making changes.
2. Check the affected user journey on a separate branch. Inspect existing DOM hooks, hash routes, storage keys, and cache behavior before changing them.
3. Keep the diff scoped. Run `git diff --check` and `npm test` after each phase. Add focused tests when a behavior changes or a specific regression needs coverage.
4. Report files changed, commands run and results, unverified scenarios, and any assumptions. Wait for review before continuing into an unapproved phase.

## Project skills

- [Design a UI or user journey](.agents/skills/dafter-ui-ux/SKILL.md)
- [Implement a frontend change](.agents/skills/dafter-frontend/SKILL.md)
- [Review quality and run verification](.agents/skills/dafter-quality/SKILL.md)
