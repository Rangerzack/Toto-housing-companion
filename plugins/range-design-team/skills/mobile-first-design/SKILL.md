---
name: mobile-first-design
description: Mobile-first responsive design rules and breakpoints - layout from 320 px up, touch targets, thumb reach, typography, forms and performance on phones. Use when designing or reviewing any responsive web UI.
---

# Mobile-first design

Design the 390 px layout first, then let it grow. Test at **320, 390, 768,
1024 and 1280 px**; screenshot 390 / 768 / 1280 for every review.

## Layout
- Single column by default; add columns at content-driven breakpoints (when
  line length passes ~75 characters or items become too wide), not device
  names. Use `min()`, `clamp()` and grid `auto-fit` before media queries.
- No horizontal scroll at 320 px. Long words, URLs, phone numbers and
  buttons must wrap (`overflow-wrap: anywhere` on user/server text).
- Primary action reachable without precision: full-width or bottom-anchored
  on mobile, never hidden behind hover.
- Sticky elements cost scarce height: at most one sticky bar on mobile.

## Touch
- Targets at least 44 x 44 px (WCAG 2.2 minimum 24 px), 8 px apart.
- Inputs use the right `type`/`inputmode`/`autocomplete` so the right
  keyboard appears and autofill works.
- No interaction that needs hover, double-tap or precise drag.

## Type
- Body 16 px minimum (prevents iOS zoom on focus), line-height 1.4-1.6,
  measure 45-75 characters. Fluid headings with `clamp()`.

## Performance
- Content visible before JavaScript finishes; skeletons only for > 300 ms
  waits; images sized (`width`/`height`) to avoid layout shift; fonts with
  `font-display: swap`; respect `prefers-reduced-motion` and
  `prefers-reduced-data` where it matters.

## Checks
Use the `design-qa` script at all widths and look for: overflow, clipped
text, overlapping controls, targets < 44 px, content hidden at one width that
exists at another without reason, and a different primary action order
across widths.
