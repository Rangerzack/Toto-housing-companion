---
name: range-design-system
description: Range Lab's design system and brand rules as implemented in Toto Housing Companion (Annum Housing brand) - tokens, type, spacing, components, copy glossary, known drift and the target scales. Read before designing, building or reviewing any Range Lab interface, so every change extends one shared system instead of inventing a new style.
---

# Range Lab design system

Source of truth in code: the `:root` tokens at the top of `web/styles.css`
(light) and its `prefers-color-scheme: dark` block. Secondary sheets
(`web/account.css`, `web/assistant/assistant.css`, `web/data/data.css`,
`web/flows/flows.css`, `web/sop/sop.css`) must consume those tokens, not
define their own palette. The design canvas sources are in `design/canvas/`
and the 2026 redesign export in `design/upgrade/`; keep them in sync with what
ships (see CLAUDE.md "Design canvas").

## Character
Calm, warm, high-contrast, trustworthy. Built for someone on a phone during a
stressful week and for caseworkers who scan and print results. Professional,
not playful; plain, not marketing. Apply the `civic-ux` skill to every Range
Lab public product.

## Colour (semantic tokens - use these names, never raw hex)
| Token | Light | Dark | Use |
|---|---|---|---|
| `--paper` | #f3eee7 | #1b1918 | page ground |
| `--surface` | #ffffff | #262321 | raised content |
| `--surface-sunken` | #ebe6df | #2f2b28 | insets, wells |
| `--border` / `--border-strong` | #e9e3da / #d9d3cb | #3a3633 / #5a544e | dividers, inputs |
| `--ink` / `--ink-soft` / `--ink-faint` | #262626 / #3a3633 / #5a5551 | #f4f1ec / #d6d0c8 / #a8a29a | text |
| `--primary` (= `--brand`) | #bf2450 | #ee5c7b | actions, selection, links |
| `--on-primary` | #ffffff (5.86:1) | #1b1918 | text on primary |
| `--likely` / `--possible` / `--crisis` (+ `-tint`) | green / amber / deep rose | lifted | match status only, always with a text label |

Accent is for action and selection only - not decoration, not headings. Every
new text/background pair needs a measured contrast ratio in a comment
(AA: 4.5:1 body, 3:1 large text and UI parts).

## Type
- `--font`: DM Sans, self-hosted in `web/fonts/` (zack, 2026-12-20). `--font-data`
  is the same family with `font-variant-numeric: tabular-nums` for money and counts.
- Body 16 px minimum; weights 400 / 600 / 700 only.
- **Target scale** (rem): 0.75 tag - 0.875 meta - 1 body - 1.125 lead/card
  title - 1.375 h3 - clamp(1.5, ..., 1.9) h2 - clamp(1.9, ..., 2.75) h1.

## Space, radius, elevation
- **Spacing scale** (4 px base): 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4 rem as
  `--space-1` ... `--space-8` (defined in `web/styles.css`). New CSS uses the
  scale; migrate old values when you touch them.
- The hub (`web/hub/hub.css`) mirrors these values under its own names
  (`--bg`, `--pane`, `--rose`...); change both together.
- Radius: `--radius-sm` 6 px (inputs, tags, buttons), `--radius` 14 px is the
  ceiling for large containers - do not add new radii. `--radius-pill` only
  for chips/tags.
- Elevation: `--shadow-sm` / `--shadow` / `--shadow-lg`. Prefer a border or
  ground change to a shadow; never stack shadow + heavy border.

## Layout
- Widths: `--wrap` 42rem (questions, reading), `--wrap-wide` 56rem,
  `--wrap-results` 88rem. Breakpoints in use: 34, 40, 48, 60, 64, 84 rem -
  new work uses 40 / 48 / 64 rem only.
- One column on mobile; questions one per page; results answer the five
  questions in order (see CLAUDE.md "Results page").

## Components (reuse; extend with a variant before adding a new one)
`.appnav` (web/nav.js: bottom bar / left rail), `.btn` (`--primary`, `--ghost`, `--lg`, `--sm`), `.choice` (question
options), `.chip`, `.badge` (`--likely`, `--possible`), `.tag` (`--fit`),
result cards and compact rows, the crisis strip, native `<dialog>` for
details (facts left, action rail right), `.skip-link`, `.testing-banner`.
Cards are for self-contained actionable items (a programme, a rental). Lists
and rows for everything else - CLAUDE.md caps rich cards at three per
section for a reason.

## Copy glossary (one term per concept)
- **program** in the UI (US audience); "programme" appears in some code
  comments and docs - do not let it leak into UI text.
- "You may qualify" (never "eligible" - Toto does not decide eligibility).
- "Rentals within your budget", "Best next steps", "More programs that may
  help", "Your housing needs" - section names are fixed; reuse them.
- Phone numbers as `tel:` links; money as "$1,240 a month".

## Known drift (fix when touching the area, not as a drive-by)
Measured 2026-12-19 on `web/styles.css`: no spacing tokens (raw rem values
everywhere), ~25 distinct font sizes, weights 500/550/650 alongside
400/600/700, raw radii 5/6/8/10 px and 999px beside the tokens, 17 shadows,
and eight different breakpoints. Consolidating these is a design-system task
for `design-system-architect`, done as its own approved change.

## Non-negotiables from CLAUDE.md that design work must respect
211 for everyone, a specialised crisis line only for someone who said crisis
or unhoused;
never hard-exclude for missing information; never truncate cards and always
show the benefit; signing in is never required and the privacy line stays;
no `innerHTML` with user or server text on account pages.
