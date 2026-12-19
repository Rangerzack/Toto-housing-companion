---
name: enterprise-ui
description: Patterns for professional, task-dense interfaces - dashboards, admin and caseworker tools, tables, filters, forms, bulk actions, detail views. Use when designing screens people use repeatedly to get work done, where efficiency and scanability matter more than persuasion.
---

# Enterprise UI

People use these screens daily. Optimise for speed, accuracy and trust.

## Layout
- Predictable regions: global nav, page header (title, key status, primary
  action), content, secondary panel. Same placement on every screen.
- Use a 4 or 8 px spacing grid from the design system. Density comes from
  tighter spacing steps, not smaller text: body never below 14 px (16 px on
  mobile).
- Prefer tables and lists over card grids for collections. Cards only for a
  small number of heterogeneous objects.

## Data display
- Tables: left-align text, right-align numbers, tabular figures, units in the
  header, sticky header, sortable columns marked with `aria-sort`, row
  actions visible on focus (not hover-only), empty and loading rows.
- Show status with text + icon/shape, never colour alone.
- Dates relative where recency matters ("2 days ago") with the absolute date
  available; money with currency and consistent precision.
- Truncate only with a way to see the full value; never truncate a name that
  identifies the record.

## Workflows
- One primary action per view; destructive actions separated and confirmed
  with the object named ("Delete 3 applications").
- Filters show what is applied and how to clear it; results count updates.
- Forms: one column, labels above fields, group with fieldsets, inline
  validation after blur, errors summarised at top on submit with links to
  fields. Save state and allow resume for long forms.
- Bulk actions: select-all-on-page vs all-results is explicit.
- Keyboard: every action reachable; shortcuts optional and discoverable.

## Feedback
- Every action acknowledges within 100 ms; > 1 s shows progress; failures say
  what happened and what to do, and keep the user's input.

## Avoid
- KPI tiles nobody acts on, decorative charts, gradient headers, icon-only
  buttons without labels, modals for content that should be a page.
