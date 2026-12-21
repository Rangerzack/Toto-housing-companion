# Pilot readiness, phase 3: regional data quality

Branch `claude/project-thread-emg1fk`, 2026-12-21. Scope: phase 3 of the
pilot-readiness brief only (zack, 2026-12-21). Live data was read through the
public REST API with the publishable key; nothing was written to the live
database and no edge function was deployed.

## What changed

| Task | Status | What | Files | Tests |
|---|---|---|---|---|
| OR-1 | Done (figures still owner-blocked) | Expired OR-SMI can't produce a verdict: the live view drops expired rows, and the program says Toto doesn't have this year's figure. Inventory and FFY2027 loading steps. | `web/matcher.js`, `docs/oregon-smi-ffy2027.md` | `tests/regional_data.test.js` |
| REGION-1 | Done | Utility programs with no rule row use their own state's SMI (was OR-SMI for every state). Cross-state tests (OR/MN/CA, and "Jackson" in two states). My plan keeps choices a new area no longer matches, shows them apart with status and notes, and they no longer count as deciding a need. | `web/matcher.js`, `web/hub/plan.js`, `web/plan/plan-page.js`, `web/plan/plan-state.js` | `tests/regional_data.test.js` |
| CA-2 | Done | Waitlists tell apart: no data for the region (Orange County "coming soon" with Programs and Rentals buttons), failed load (Try again), none on file (says that doesn't mean none exist), filtered. | `web/affordable.js`, `web/data-api.js`, `web/matches/matches.js` | `tests/waitlist_states.test.js` |
| OR-3 / MN-4 / CA-3 | Done (display) + loader fix | `applicantText(text, kind)` rewords research notes at display time on Matches, My plan, Home, the screener and the dashboard. 808 of 2,774 applicant-facing cells change. Stored text is untouched. Loader now holds inactive the rows research marks DO NOT REFER / funds exhausted / "no program was found" (3 rows). | `web/plain-text.js`, render sites, `scripts/load_data.py` | `tests/plain_text.test.js`, `scripts/tests/test_load_data.py` |
| DATA-1 | Audit + recommendation (below) | | | |
| MATCH-3 | Done | Programs tab: programs outside the person's named needs, and records with no rules or not verified, move into "More helpful resources (N)". Nothing dropped, order and verdicts unchanged. | `web/hub/plan.js`, `web/matches/matches.js`, `web/matches/matches.css` | `tests/ranking_quality.test.js` |

## Test results

- `deno test --allow-env --allow-read tests/ supabase/functions/`: 189 passed
  (baseline before phase 3: 173 passed, 0 failed).
- `pytest scripts/tests`: 16 passed (baseline 15).
- `scripts/test_migrations.sh`: all SQL checks passed at baseline; no
  migration in this change.
- Browser check (Playwright, local `serve web`, fictional answers held in the
  tab only, no account): Matches (Recommended, Waitlists, Programs) and My plan
  for Jackson OR, Stearns MN and Orange CA, at 390 and 1280 px, light and dark.
  48 page states, no page errors, axe-core (WCAG 2.0/2.1/2.2 A and AA rules):
  0 violations. No research-note text ("VERIFY", "Rangefinder", "Range API",
  "Do not refer", "Unknown —") in any rendered page.
  Rentals did not load locally (the housing-search function only answers the
  site's own origin), so the rentals tab was seen only in its error state.
  axe passing is not proof of full accessibility; no screen-reader pass was
  done in this phase.

## DATA-1: freshness and verification (live, 2026-12-21)

Active programs: OR 74, MN 62, CA 220.

| | OR | MN | CA |
|---|---|---|---|
| Source URL on file | 74/74 | 62/62 | 220/220 |
| Verification date on file | 74/74 | 62/62 | 220/220 |
| Median days since verified | 72 | 133 | 75 |
| Oldest verification (days) | 143 | 133 | 75 |
| County coverage on file | all | all | all |
| Benefit not stated | 40 | 9 | 53 |
| No usable phone number | 5 | 12 | 21 |
| No how-to-apply | 4 | 1 | 16 |
| Status unknown | 8 | 1 | 29 |

What the schema already holds: source URL (`programs.source_url`,
`verification.primary_source`), last verified (`verification.last_verified`),
confidence, data gaps, waitlist notes, contacts, county coverage
(`program_counties`), application status and window (free text), and for
income limits real `effective_date` / `expires_date` columns. What it lacks:
a structured effective / expiry date for a *program* (it is buried in
`application_status` text, which `web/insights.js` already parses for
reopen dates) and one confidence scale (live values mix HIGH,
MEDIUM-HIGH, MEDIUM, MEDIUM-LOW, LOW-MEDIUM, LOW).

Contradictory or doubtful records to fix at the source:

- `PROV-OHDC-EAP-JACKSON` (OR): status says "CONFLICT — page says NOW OPEN
  and also that the cooling program closed".
- `HO-MPL-05`, `HO-DPLPLUS-04` (MN): benefit amounts the research marks as
  conflicting / not reliably verified.
- `CITY-BUENAPARK-SENIOR-WATER` (CA): status is a research note ("EXISTS per
  two city page titles indexed by search").
- `RA-HISOC`, `RA-TEENPROJECT`, `RA-RADIANT-HEALTH-EFA` (CA): status "not
  verified"; they show only as "Other resource".
- `HO-FIRSTGEN-06` (MN), `HO-RPR-ALISOVIEJO` (CA), `STC-UB-35` (MN): active
  live but should not be (fixed in the loader; needs a load-data run).
- The CA phone cell for `CHAR-URCC-JACKSON` and `CHAR-STEP-EFA` holds a
  number marked unverified; `phoneLink()` still links it.

Recommended lightweight process (no new tables):

1. Keep `verification.last_verified` as the clock: a program is due for a
   re-check 90 days after it (180 for statewide utility tariffs). A small
   scheduled report, like `check-refresh.yml` does for income limits, opens
   one issue listing what is due.
2. Normalise confidence to four values in the loader (High, Medium, Low, Not
   verified) so the UI and the assistant read one scale.
3. Keep `check-links.yml` (monthly) for source and form URLs.
4. Fix the research cells listed above in the tracker sheet, so display
   rewording is a safety net rather than the fix.
5. Pilot feedback ("this is wrong") should name the program id, so each report
   lands on one row to re-verify.

## Still blocked or not done

- FFY2027 Oregon SMI figures: owner must confirm the published figures and run
  the load (steps in `docs/oregon-smi-ffy2027.md`). The HHS page could not be
  fetched from this environment.
- The loader fix takes effect only on the next **load-data** run (writes
  production; zack's OK needed).
- The assistant (`toto-assistant`) bundles `web/matcher.js`; the
  own-state SMI fallback reaches it only on the next function deploy. No
  program relies on that fallback today, so nothing changes for anyone now.
- Phase 1 work started earlier (private "no stable home" card, shared
  redaction) is paused, saved as patches in project files
  `pilot-readiness/phase1-paused/`, not in this branch.
