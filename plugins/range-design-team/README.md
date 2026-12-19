# range-design-team

A Claude Code plugin that makes Claude work as a senior product design and
UX/UI engineering team: seven specialist agents and ten reusable skills. It
has no hooks, no MCP servers and no network calls of its own; the only script
(`skills/design-qa/scripts/capture.mjs`) drives a local Playwright browser.

Range Lab-specific rules (brand, tokens, glossary) are **not** in this plugin:
they live in each project, e.g. `.claude/skills/range-design-system/` and the
"Design standards" section of `CLAUDE.md` in this repository.

## Install globally (all your projects)

In a terminal on each machine (Windows PowerShell, macOS or Linux):

```
claude plugin marketplace add Rangerzack/Toto-housing-companion
claude plugin install range-design-team@range-lab
```

Before this branch is merged, install from a local checkout instead:

```
git clone -b claude/project-thread-h0feqh https://github.com/Rangerzack/Toto-housing-companion
claude plugin marketplace add ./Toto-housing-companion
claude plugin install range-design-team@range-lab
```

Inside a session the same works as `/plugin marketplace add ...` and
`/plugin install ...`. Check with `claude plugin details range-design-team`.
Update later with `claude plugin marketplace update range-lab`.

Opening this repository also offers the plugin automatically, because
`.claude/settings.json` lists the marketplace and enables it for the project.

For browser QA the capture script needs Playwright once per machine or
project: `npm i -D playwright axe-core` then `npx playwright install chromium`.

## Agents

Ask for them by name ("use the independent-design-critic agent to review the
results page") or let Claude pick them from their descriptions. `/agents`
lists them. Plugin agents are namespaced, e.g.
`range-design-team:principal-product-designer`. `opus` and `sonnet` always
resolve to the latest model in that family.

| Agent | Model | Role | Edits files? |
|---|---|---|---|
| principal-product-designer | Opus | Leads major design work; runs `design-process`; owns the brief and approval gate | yes (briefs, docs) |
| ux-researcher | Sonnet | Evidence: journey audits, jobs-to-be-done, test plans | no |
| senior-ui-designer | Opus | Visual and interaction design inside the system; static prototypes | prototypes only |
| design-engineer | Sonnet | Implements approved designs; presentation only; Playwright-verified | yes |
| design-system-architect | Sonnet | Tokens, components, consolidation, drift review | yes |
| accessibility-specialist | Sonnet | WCAG 2.2 AA audits in a real browser | no |
| independent-design-critic | Opus | Unanchored critique from screenshots; never sees the rationale | no |

## Skills

Invoke with `/range-design-team:<skill>` or by describing the task.

| Skill | Use it for |
|---|---|
| design-process | The mandatory workflow for major design tasks, with the approval gate and report template |
| ux-research | Inventory, journey audit, heuristics, synthesis, test plans |
| enterprise-ui | Dense task tools: tables, filters, forms, dashboards |
| civic-ux | Public-service products for people under stress |
| mobile-first-design | Responsive rules, breakpoints, touch, phone performance |
| ux-writing | Interface copy rules and review format |
| visual-critique | Structured critique including the generic-AI-aesthetic check |
| accessibility-audit | WCAG 2.2 AA procedure, automated + manual |
| design-qa | Playwright journeys at 390/768/1280, light/dark, with a report |
| component-architecture | Token layers, component specs, CSS architecture, safe system changes |

## Example prompts

- "Audit the results page read-only: run design-qa on the renter journey,
  then have the independent-design-critic and accessibility-specialist review
  it."
- "Redesign the dashboard. Follow design-process; stop at the approval gate."
- "design-system-architect: inventory the spacing and type values in
  web/styles.css and propose scales."

## Companion plugins (evaluated 2026-12-19)

| Plugin | Source | Verdict |
|---|---|---|
| Frontend Design | Anthropic (official directory) | Already enabled. Keep: aesthetic direction; our skills add the system and process. |
| Design | Anthropic (`knowledge-work-plugins/design`) | Recommended. Critique, design-system, UX copy, accessibility, research synthesis, handoff. Its bundled MCP connectors (Figma, Linear, Slack...) stay off until you connect them. |
| Playwright | Microsoft, via the official directory | Recommended for interactive browsing in sessions. `design-qa`'s script works without it. |
| Figma | Figma (official directory) | Install only if Range Lab designs in Figma; needs a Figma sign-in. |
| UI/UX Pro Max | nextlevelbuilder, MIT, v2.15.0 | **Not recommended.** No hooks and its core search is local Python over CSV files, but it installs 7 skills including logo/banner/slides generators whose scripts call third-party image APIs (atlascloud, muapi, martllm) with your API keys and run `npx shadcn`. Its premise - pick one of 80 styles and 194 palettes - works against "one shared design system", and it has no vanilla HTML/CSS stack. |
| Impeccable | Paul Bakaus, Apache-2.0, v4.13.16 | **Not recommended as a global plugin.** Good anti-pattern guidance, but the plugin registers SessionStart, PostToolUse (every Edit/Write) and Stop hooks that run a launcher which downloads and executes a prebuilt native binary from GitHub releases (checksum-pinned in the same repo). That is code from one maintainer running on every edit in every project. If wanted, try it in one throwaway project scope first, or borrow its ideas - our `visual-critique` skill already covers the anti-pattern check. |
