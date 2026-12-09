---
name: dafter-frontend
description: Implement Dafter UI changes with native HTML, CSS, JavaScript, and compatible PWA updates.
---

# Implement Dafter interfaces

- Use semantic HTML, shared CSS components and custom properties, and existing JavaScript entry points. Prefer logical CSS properties for spacing and positioning.
- For localization changes, centralize UI strings and set the root `lang` and `dir` together. Use `Intl` for dates, numbers, and amounts. Keep values stored in records stable. Include validation, dialogs, notifications, and accessible names in the translation review.
- Preserve hash routes, form behavior, storage and backup formats, and existing customer, renewal, payment, report, task, sync, and notification workflows. Render customer-controlled text with safe DOM APIs and validate outbound URLs.
- Coordinate new or renamed static assets with the offline cache. Verify a fresh load and an update from the prior cache. Keep cache updates separate from persistent record storage.
- Use the [quality skill](../dafter-quality/SKILL.md) before submitting the change for review.
