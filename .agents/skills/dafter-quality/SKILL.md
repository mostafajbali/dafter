---
name: dafter-quality
description: Review Dafter usability, accessibility, security, performance, and Playwright coverage before handing off a change.
---

# Review a Dafter change

1. Read the diff against the phase scope and run `git diff --check` and `npm test`. Use the [local commands](../../../docs/development-workflow.md). Use synthetic fixtures and mock cloud interactions when needed.
2. For UI changes, check phone, tablet, and desktop sizes in both supported directions. Review horizontal overflow, keyboard order, route focus, headings, accessible names, contrast, zoom, and form feedback. Report manual checks separately from automated ones.
3. For behavior changes, cover the normal entry point and the affected edge case. For storage, sync, or offline changes, check existing records, interrupted uploads, retries or conflicts, and cache upgrades as applicable.
4. For performance, compare like-for-like runs using the same device profile and fixture size. Record the relevant metric and distinguish measured changes from hypotheses.
5. Review data exposure, permissions, untrusted URLs, and logs. Test authorization or migration changes only in an explicitly approved isolated environment. Screenshots, test output, and commits must contain synthetic data only.

Report passed and failed checks, files changed, and checks that still need a device or approved environment.
