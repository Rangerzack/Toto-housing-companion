---
name: component-architecture
description: How to structure UI components and tokens so a product keeps one design system - token layers, component anatomy, variants and states, naming, CSS architecture, and how to add or change components without drift. Use when building or refactoring UI code or extending a design system.
---

# Component architecture

## Token layers
1. **Primitive:** raw scales (colour ramps, `--space-1..12`, type sizes,
   radii, shadows, durations). Not used directly in components.
2. **Semantic:** purpose names mapped to primitives, with light and dark
   values: `--ink`, `--ink-soft`, `--surface`, `--border`, `--primary`,
   `--on-primary`, `--status-success`, `--space-section`, `--radius-control`.
3. **Component:** only when a component needs a tunable (`--btn-height`).

Every text/background semantic pair records its contrast ratio.

## Scales (defaults if the project has none)
- Spacing 4 px base: 4, 8, 12, 16, 24, 32, 48, 64.
- Type: 12, 14, 16, 18, 20, 24, 30, 36 (max ~7 in use on one screen).
- Radius: 2-4 (inputs, tags), 6-8 (buttons, panels), full (avatars only).
- Elevation: 0, 1 (raised), 2 (overlay). Borders before shadows.

## Component spec (write it before building a new one)
Purpose and when NOT to use it - anatomy - variants (max 3-4) - sizes -
states: default, hover, focus-visible, active, disabled, loading, error,
selected - content rules (min/max text, truncation, wrapping) - responsive
behaviour - accessibility (element/role, name, keyboard, announcements) -
examples.

## CSS architecture
- Semantic HTML elements first; classes in BEM-like `block__element--modifier`
  (or the project's existing convention - match it).
- Components read tokens, never raw values; no `!important`; no IDs for
  styling; no magic numbers - add to the scale or justify in a comment.
- Layout primitives (stack, cluster, grid, sidebar) separate from
  components so spacing lives in one place.
- Logic and presentation separated: a restyle must not need a JS change.
  If it does, flag it - it may be a business-logic change needing approval.

## Changing the system
1. Inventory usages (grep). 2. Add the new token/variant. 3. Migrate usages.
4. Remove the old one. 5. Update the design-system documentation in the same
change. 6. Screenshot every screen that uses it at 390/768/1280.
