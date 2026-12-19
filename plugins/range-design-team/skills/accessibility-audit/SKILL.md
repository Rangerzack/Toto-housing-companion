---
name: accessibility-audit
description: A WCAG 2.2 AA audit procedure for rendered web UI combining axe-core with manual keyboard, focus, screen-reader-name, contrast, reflow, target-size and motion checks. Use before shipping any UI change and when asked to check accessibility.
---

# Accessibility audit (WCAG 2.2 AA)

Audit the running page in a browser. Source-only review misses most issues.

## Automated
Run the `design-qa` capture script with `--axe` (it injects axe-core when the
`axe-core` package is resolvable; otherwise it reports that axe was skipped).
Treat axe results as a floor, not a verdict.

## Manual checklist
| Area | Check | WCAG |
|---|---|---|
| Keyboard | Every journey completes with Tab/Shift-Tab/Enter/Space/Esc/arrows; no traps | 2.1.1, 2.1.2 |
| Focus | Visible on every control, not obscured by sticky bars; order matches visual order | 2.4.7, 2.4.11, 2.4.3 |
| Dialogs | Focus moves in, is contained, Esc closes, focus returns to the trigger | 2.4.3 |
| Names | Buttons/links/inputs have accessible names matching visible labels | 4.1.2, 2.5.3 |
| Structure | One h1; headings in order; landmarks; lists are lists; tables have headers | 1.3.1 |
| Forms | Labels tied to inputs; errors in text, linked to fields, announced; required marked | 3.3.1, 3.3.2 |
| Contrast | Text 4.5:1 (3:1 large); UI parts and focus rings 3:1 - computed, light and dark | 1.4.3, 1.4.11 |
| Colour | Never the only signal for status or errors | 1.4.1 |
| Reflow | No 2-D scroll at 320 px; content survives 200% text and text-spacing overrides | 1.4.10, 1.4.12, 1.4.4 |
| Targets | >= 24 x 24 px (aim 44) | 2.5.8 |
| Motion | Respects prefers-reduced-motion; nothing flashes | 2.3.3 |
| Status | Async results announced (`role=status`/`aria-live`) | 4.1.3 |
| Language | `lang` set; links make sense out of context | 3.1.1, 2.4.4 |
| Auth | No cognitive test to log in; paste allowed | 3.3.8 |

## Output
Table: issue, WCAG criterion, severity (blocker/major/minor), location
(selector + screenshot), who is affected, fix. Then a list of what was NOT
tested (e.g. real screen reader on iOS). Never mark untested items as passing.
