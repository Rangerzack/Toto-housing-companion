---
name: design-qa
description: Browser QA for rendered UI with Playwright - runs real user journeys at mobile 390, tablet 768 and desktop 1280 px (light and dark), captures screenshots, and checks overflow, touch targets, console errors, failed requests and axe-core. Use to inspect an existing interface, verify a UI change, or gather evidence for a critique or audit.
---

# Design QA

Judge the interface people actually see. Always capture the rendered page;
never sign off from source code.

## 1. Serve the product
Use the project's documented way to run it (its CLAUDE.md). For a static
site: `npx serve <dir> -l 8777`. Never open HTML via `file://`.

## 2. Write the journey
A journey is the path a real person takes to a goal, not a list of URLs.
Save it as JSON (keep journeys in the project, e.g. `design/journeys/`):

```json
{
  "name": "renter-finds-help",
  "start": "/",
  "steps": [
    { "shot": "01-intro" },
    { "click": "role=button[name=/get started/i]" },
    { "check": "role=radio[name='Oregon']" },
    { "click": "role=button[name=/continue/i]" },
    { "fill": ["role=textbox[name=/income/i]", "1450"] },
    { "press": "Enter" },
    { "waitFor": "role=heading[name=/results/i]" },
    { "shot": "05-results" }
  ]
}
```

Selectors are Playwright selectors; prefer `role=`/`text=` (what users
perceive) over CSS classes. Step types: `goto`, `click`, `fill`, `check`,
`select`, `press`, `waitFor`, `wait` (ms), `scroll` (selector), `shot`.
Use sample or test data only - never a real person's information.

## 3. Run it
```
node "${CLAUDE_SKILL_DIR}/scripts/capture.mjs" \
  --base http://localhost:8777 --journey design/journeys/renter.json \
  --out design/qa/<date>-<task> --widths 390,768,1280 --schemes light,dark --axe
```
(`${CLAUDE_SKILL_DIR}` is this skill's folder; the script is
`scripts/capture.mjs` next to this file.) Without `--journey` it captures
`--base` alone. `--block host1,host2` aborts requests to hosts you must not
touch (e.g. a production API during a read-only audit). Needs the
`playwright` package (`npm i -D playwright` once per project, or a global
install); `--axe` also needs `axe-core`.

Outputs: one full-page PNG per shot x width x scheme, and `report.md` /
`report.json` with, per shot: horizontal overflow, targets under 24 and 44
px, console errors, failed requests, and axe violations.

## 4. Inspect - actually look
Open the screenshots (Read tool) and check them against the journey's goal.
The automated numbers find regressions; your eyes find the design problems.
Compare widths side by side: does the primary action, order and content
stay consistent?

## 5. Report
For each finding: screenshot path, width/scheme, what is wrong, why it
matters to the user, the fix. List the journeys run and anything not
covered (states not reachable, real screen readers, real devices).

Keep screenshots out of commits unless the project keeps them deliberately.
