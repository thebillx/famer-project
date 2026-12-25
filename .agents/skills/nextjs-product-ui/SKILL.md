---
name: nextjs-product-ui
description: Build AgriScope frontend slices with Next.js, React, TypeScript strict mode, accessible UX states, contract-first API integration, and no frontend secrets.
---

# nextjs-product-ui

## Purpose

Guide frontend product implementation for assigned AgriScope vertical slices.

## When to use

- Creating or changing frontend screens, components, forms, or API integration.
- Defining frontend behavior for loading, empty, error, permission, stale-data, or partial-data states.
- Writing frontend tests for assigned slices.

## When not to use

- Backend-only, database-only, or satellite-provider tasks.
- Bootstrap-only tasks where application code is prohibited.
- Contract definition that has no frontend surface yet.

## Required inputs

- Task brief.
- API contract.
- UX copy requirements in Thai and English when relevant.
- File ownership assignment.

## Preconditions

- Contract status is `CONTRACT_READY`.
- File ownership is assigned.
- Existing app architecture, routing, tokens, and test setup have been inspected.

## Procedure

1. Follow existing Next.js architecture and routing.
2. Keep TypeScript strict-compatible and avoid `any` unless justified.
3. Respect Server Component and Client Component boundaries.
4. Put browser-only state, form handlers, and MapLibre usage behind client boundaries.
5. Use typed API clients generated from or aligned with the contract.
6. Use TanStack Query patterns for server state when available.
7. Use React Hook Form and Zod patterns when available.
8. Build accessible components with labels, focus states, keyboard behavior, and ARIA only where needed.
9. Use design tokens rather than raw one-off visual values.
10. Support internationalization for user-visible copy where the project requires it.
11. Implement responsive mobile-first layouts.
12. Implement loading, empty, error, permission, partial-data, and stale-data states.
13. Add or update component, integration, and E2E tests required by the task brief.
14. Produce a handoff report.

## Expected outputs

- Frontend implementation matching contract.
- UI state coverage.
- Updated tests.
- Handoff report.

## Validation

- Type check passes.
- Relevant frontend tests pass.
- Keyboard navigation works.
- Status is not communicated by color alone.
- API errors render useful recovery paths.
- No backend data or organization IDs are hardcoded.

## Visual acceptance (required before calling a screen checked)

Owner-found misses in 2026-12: a map toggle covered the field-name chip, the compare back
link sat hidden under the site header, the field date timeline fell below the fold at 768px,
the map legend covered the required map attribution, and Thai tone marks were clipped by a
tight heading line-height. Each was visible on a real screen; none was caught by tests or a
glance. For every page touched or reviewed:

1. Run it on real local screens at about 1280px, 1000px and 375px wide, with the longest real
   data (long field and farm names), not only the state you changed.
2. Scan every floating overlay (absolute or fixed chips, toggles, notices, legends, map
   controls and credits) for overlap; check bounding boxes, not just a glance.
3. Check that primary controls (date timeline, save bars, back links) are inside the viewport
   and not covered; every "←" back affordance must be a real link that is visible.
4. Check Thai text for clipped tone marks and vowels (line-height at least about 1.3 for
   headings) and for text cut off by overflow.
5. Check that no fact is said twice on one screen and no internal jargon reaches farmers.
6. Add or keep an e2e guard for any layout rule that broke (for example
   `tests/e2e/field-workspace-001.spec.ts` overlay-overlap and timeline-on-screen tests).
7. Report what was scanned and what was found; never report a screen as clean without it.

## Failure handling

- If the backend contract is incomplete, stop and return to orchestrator.
- If design tokens or component primitives are missing, propose minimal additions.
- If tests cannot run, record the command and failure reason.

## Security considerations

- Never store secrets in frontend code.
- Never call Copernicus or other secret-bearing services directly from browser code.
- Do not store long-lived tokens in `localStorage`.
- Treat all route params and form inputs as untrusted.

## Handoff requirements

Report files changed, commands executed, tests, UI states covered, accessibility checks, assumptions, risks, and next agent.

## Prohibited actions

- Do not install packages during bootstrap.
- Do not create a Next.js app during bootstrap.
- Do not change backend contracts silently.
- Do not report mock API integration as production complete.

## References

- `AGENTS.md`
- `.agents/workflows/delivery.md`
- `.agents/templates/handoff-report.md`
- Next.js, React, TanStack Query, React Hook Form, Zod, and WCAG documentation as project references.
