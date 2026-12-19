---
name: ux-research
description: Methods for evidence-based UX research on an existing product - heuristic and journey audits, jobs-to-be-done, task analysis, content inventory, usability test plans and synthesis. Use before any redesign or when asked who the users are, what's broken, or why.
---

# UX research

## 1. Inventory what already exists
- Read the project's CLAUDE.md, README, design docs, prior audits and issues.
- List every screen/route and the journeys that connect them (entry -> goal).
- Capture each journey with the `design-qa` script at 390 and 1280 px.
- Collect real content: labels, help text, error messages, empty states, and
  the real data shapes (long names, missing values, extreme numbers).

## 2. Users and goals
- For each primary user type write a job story: *When <situation>, I want to
  <motivation>, so I can <outcome>.* Base it on evidence (the product's own
  content, support notes, domain sources), and cite it.
- Note context of use: device, time pressure, stress, literacy, language,
  assistive tech, connectivity, who else is involved (caseworker, family).

## 3. Journey audit
For each journey, step by step: what the user must know, decide and do;
where they can fail; how many inputs/clicks; what feedback they get. Score
with Nielsen's 10 heuristics, and record:

| # | Step | Finding | Heuristic | Severity | Evidence | Confidence |

Severity: **blocker** (cannot complete), **major** (completes with error or
real doubt), **minor** (friction), **polish**.

## 4. Synthesis
- Cluster findings into themes; rank by severity x reach.
- Keep observation, inference and recommendation separate and labelled.
- Say what you could not learn without real users and propose the cheapest
  study that would settle it (5-user moderated test, unmoderated first-click,
  tree test, survey of 3 questions, analytics query).

## 5. Usability test plan (when asked)
Goal, participants (who, how many, recruitment incl. assistive-tech users),
tasks written as scenarios without UI words, success criteria, metrics (task
success, time, errors, SEQ), script, consent and data handling.

## Rules
- Never fabricate quotes, participants or numbers.
- Test households and sample data only; never real applicants' data.
