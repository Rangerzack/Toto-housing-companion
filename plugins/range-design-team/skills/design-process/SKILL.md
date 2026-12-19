---
name: design-process
description: The mandatory end-to-end workflow for major design tasks (redesigns, new flows, new surfaces) - research, exploration, approval gate, implementation, independent critique, browser testing at three widths, accessibility review, revision. Use whenever a design change is more than a small visual fix.
---

# Design process

A task is **major** if it changes a flow, adds or removes a screen or a
section, changes navigation, introduces a component or token, or touches more
than one screen's layout. Small fixes (a misaligned icon, a contrast bug, a
typo) may skip to step 5 and then 6-8.

## Guardrails (all steps)

- **Scope:** visual and interaction design only. Do not change business
  logic, eligibility or pricing rules, permissions, authentication, API or
  backend behaviour, data files or database schemas without the person's
  explicit written approval for that specific change.
- **One system:** reuse the project's design system (its design-system skill,
  e.g. `range-design-system`). Inventing a new visual style needs approval.
- **Evidence:** every claim about the current UI cites a screenshot of the
  rendered page, taken with the `design-qa` capture script.
- **Never overwrite** existing configuration, tokens or docs without reading
  them first and saying what changes.

## Steps

1. **Research** (`ux-researcher`, skill `ux-research`). Analyse the existing
   product: users and their goals, the jobs each screen does, brand, code and
   patterns, real content and data, known pain. Walk the real journeys and
   capture them. Output: a findings list with severity and evidence.
2. **Frame** (`principal-product-designer`). Problem statement, success
   measure, constraints, explicit out-of-scope list, components/tokens to
   reuse.
3. **Explore** (`senior-ui-designer`). 2-3 genuinely different directions as
   static prototypes (scratch/design folder, never production code), captured
   at 390 / 768 / 1280 px, each with its trade-off and a recommendation.
4. **Approval gate.** Present the options and the recommendation to the
   person and STOP until they choose. Record the decision (date, choice,
   quote) in the brief. No production code before this.
5. **Implement** (`design-engineer`, skill `component-architecture`). Tokens
   and components from the system; semantic HTML; presentation-only diff.
   Run the project's existing tests: they must still pass.
6. **Independent critique** (`independent-design-critic`, skill
   `visual-critique`). Give it the screenshots, the URL and the user goal -
   not the rationale. It must not be the agent that designed or built it.
7. **Browser testing** (skill `design-qa`). Real journeys, not page loads, at
   mobile 390, tablet 768 and desktop 1280 px (plus 320 px reflow), light and
   dark, keyboard only. Console clean, no horizontal overflow, every state.
8. **Accessibility review** (`accessibility-specialist`, skill
   `accessibility-audit`). WCAG 2.2 AA.
9. **Revise.** Fix must-fix items from 6-8, re-run 7 on what changed, and
   report: what changed, before/after screenshots, open should-fix items, and
   anything not verified.

## Report template

```
## <task> - design report
Decision: <option chosen, by whom, when>
Changed: <files> (presentation only: yes/no, and why if no)
Before/after: <screenshot paths at 390/768/1280>
Critique: <must-fix resolved / open>
QA: <journeys run, widths, modes, console, overflow>
Accessibility: <issues fixed / open / untested>
Not verified: <list>
```
