# Toto Housing Companion

A housing-assistance screener for Southern Oregon, Central Minnesota and Orange
County, California (Annum
Housing / annumhousing.com). Live at
https://rangerzack.github.io/Toto-housing-companion/ (staging at `/staging/`).
GitHub: `Rangerzack/Toto-housing-companion`. Backend: Supabase project
`vhhcicawkhokncnhzboe` (Postgres + PostgREST, public read via the publishable
key in `web/config.js` — that key is safe to commit; the `SUPABASE_DB_URL`
repo secret must always hold a full `postgresql://` URL, never a bare
password).

The frontend is static (no build): `web/` is the site. To preview, serve the
`web/` folder with any static server (e.g. `npx serve web -l 8777`) — never
open index.html via file://, the app fetches from Supabase and uses history
navigation. `?v=__BUILD__` in the HTML is rewritten to the commit SHA at
deploy time.

## Data rules (user-established, non-negotiable)

- **One program, one dataset.** Never cross-validate one income dataset
  against another; verify against the program's own source text.
- **Each PHA publishes its own limits.** HAJC-HCV is Jackson only, JHCDC-HCV
  is Josephine; never substitute HUD-MFI for a PHA table.
- **Never hard-exclude on missing information.** Unticked box / unpublished
  limit / undocumented tenure ⇒ keep and flag. Income excludes only above
  110% of the published limit (margin justified by estimate roughness and
  per-program income windows — NOT "deductions").
- **QUALIFYING wording = any-of gates.** A rule cell starting "QUALIFYING:"
  (or containing "qualifies") is one of several routes in; matcher pools a
  program's qualifying gates and any single match satisfies the group.
- **CI output is canonical for generated files** (`web/flows/`,
  `docs/flows.json`): PowerShell 5.1 vs 7 format JSON differently, so local
  runs of `scripts/gen_flows.ps1` are preview-only — the generate-flows
  workflow commits and then dispatches deploy-pages.
- **Every market gets the same guidance treatment.** Results group by program
  type and population-targeted programs rank first via the matcher's `fit`
  boost. The code is market-agnostic; when building a new market's matrix,
  fill the population gate columns (veteran, age, disability, children,
  crisis) and record homeless-serving wherever true — the matcher reads
  tenure + crisis rule + program name for it because markets document it
  inconsistently. An empty gate column silently costs a program its boost.

## Results page (2026 redesign)

Built from the design canvas the user exported (`design/upgrade/`). The page
answers five questions in order and the sections ARE those answers: a
plain-language headline plus a **Your housing needs** summary card (which
replaced the answer chips; every line jumps back to its question), a **crisis
strip** shown only when the results contain a crisis-serving programme with a
real phone number, **Best next steps** (max three rich cards, each carrying
"Based on N of your answers"), **Rentals within your budget** (rent-first
cards saying how far under the cap each one is), and **More programs that may
help** as compact rows rather than a wall of cards. The detail dialog leads
with the match reason and puts a numbered *What to do next* rail beside the
facts, with the call button as step one.

Crisis lines (zack, 2026-12-20, replacing the earlier "read from the
programme" rule): 211 is shown to everyone on every page; a programme's
specialised line (DV hotline, shelter line) leads the results only for someone
who said crisis or unhoused (`pickCrisisLine(matches, answers)` in
`web/crisis.js`). Whether a programme serves a crisis is still read from the
programme (`servesCrisis()`). Phone links go through `phoneLink()`, which takes
the first real number from a free-text contact cell.

Palette and type (overhaul phase 2, zack 2026-12-20): one warm look on every
page, hub included: `--paper #f3eee7`, white cards, ink `#262626`, accent
`#bf2450` (white on it 5.9:1), success `#2a6f51`; dark mode is warm near-black
with the accent lifted to `#ee5c7b` and `--on-primary` flipped to near-black.
DM Sans is self-hosted (`web/fonts/`), so no page calls Google Fonts.
`web/nav.js` + `web/nav.css` give every main page the same five places (Home,
Matches, Talk to Toto, My plan, Profile) as a bottom bar on phones and a left
rail from 40rem, with 211 in the rail.

My plan (zack, 2026-12-20, chose "A. Plan page of its own"): the plan Toto
builds need by need lives on its own page, `/plan/` (`web/plan/plan-page.js`),
not only in the chat. Each need can hold more than one choice (plan state in
sessionStorage `toto-hub-plan` as `{chosen: {lineId: ref[]}, skipped}`,
helpers in `web/hub/plan.js`; signed in, choices are also saved items). The
hub shows a plan tray ("Your plan X of Y needs done" + See plan) and, once
every need is decided, "See my plan" or "Keep working with Toto". Each need on
the plan page links back to the hub on that need (`/hub/?need=<id>`, the
param is stripped once read).

Matches and plan statuses (overhaul phase 3, zack 2026-12-20): `/matches/`
(`web/matches/matches.js`) is the nav's Matches for everyone: Recommended /
Rentals / Waitlists / Programs with view-only filters (need, open now, likely
fits, rent, bedrooms, type, waitlist open, nearby counties); filters hide,
they never exclude in the matcher. Each card answers what, why, what you may
get, known / still to check, availability, checked date and next step, with
eligibility, availability and plan status as separate pills. My plan gives
every item one of the nine statuses (`STATUSES` in `web/hub/plan.js`), a note,
who was contacted and a follow-up date; a due follow-up becomes "Do this
next". Guests keep them in the tab; signed in they live on the saved item
(`saved_opportunities.status/contact/follow_up_on`, migration 0024, applied
with zack's OK) via `web/plan/plan-state.js`. Waitlist buildings saved from
Matches are `listing` rows whose snapshot has `kind: 'affordable'`. The old
`/dashboard/` and screener results still exist; they are not redirected yet.

## Screener flow (as shipped)

Q3 is multi-select (`answers.help` array: rental | staying | buying |
utility); rent-or-own is asked only when staying is picked, other needs imply
tenure. A not-stably-housed checkbox on the circumstances step widens tenure
matching and implies the crisis box. Results: compact uniform cards (never
truncate, benefit always visible), 4 per category section behind Show-more,
details in a native `<dialog>` (facts left, action rail right) — cards never
expand in place. Share links encode answers in the `#a=` hash (7 or 8
parts; the 8th is bedrooms, absent on legacy links), but only when the person
taps "Copy link to these results" (with a note that the link holds their
answers): the address bar and history never carry answers, a shared hash is
stripped after it is read, and the hub hands answers to the screener through
sessionStorage.

## Rental listings (Range Lab API)

Picking "Finding a rental" adds a bedrooms question and opens the results
with an **Available rentals** section: live listings from Range Lab's
Housing Data API, fetched through the `housing-search` Supabase edge
function (`supabase/functions/housing-search/`) so the private `rl_live_…`
key never ships to the browser. The function holds `HOUSING_API_URL` and
`HOUSING_API_KEY` as Supabase secrets. The API has no county filter and
~27,000 rows a state (20 a page, city names matched case-sensitively), so
the frontend sends `cities=` (every `CITY_COUNTIES` city in the counties
searched, `areaCities()`) and the function reads each city in full,
retrying throttled pages (`meta.partial` if one never comes back); without
cities it falls back to a 500-row statewide read. Searches read a stored copy
first (zack chose it 2026-12-21): `rental_listings` + `rental_sync_cities`
(migration 0025, public read, service-role writes) are filled by the
`housing-sync` edge function, which the sync-listings workflow calls every
15 minutes; each run reads a batch of `CITY_COUNTIES` cities in Annum's
markets only (zack, 2026-12-21; `MARKETS` in housing-sync), stalest first, inside an 80-request budget and stops at
the first 429. `fetchAreaListings()` uses stored rows for cities synced in
the last 7 days and the live search for the rest, and falls back to live
entirely if the stored read fails. A town missing from
`CITY_COUNTIES` is never searched, so add towns as they turn up; the deploy-functions workflow ships it (needs the
`SUPABASE_ACCESS_TOKEN` repo secret). `web/housing.js` (no DOM, testable
alone) normalizes and screens listings; the API has no county field, so
`CITY_COUNTIES` in `web/config.js` maps cities to counties — unmapped
cities are shown, never hidden, per the no-hard-exclusion rule. Annum's
Oregon market is Jackson, Josephine, Douglas, Coos and Curry
(`RENTAL_REGIONS`): a pick in any of them searches all five rentals and
waitlists unless "Include nearby counties" is turned off
(`includesNearby()`: `answers.nearby !== false`; zack, 2026-12-21,
replacing "own county by default"). The feed also
carries office, retail and warehouse space: `isNonResidential()` drops a
listing that says it is commercial (in its category, name, or description,
e.g. "commercial", "office space", a 3-5 year lease), so the screener, the
dashboard and the hub never show it. Silence about use keeps a listing. A broken
listings feed degrades to an inline note; it never blocks program results.

## Range resources (mixed into programs)

Range's resource directory (`/api/v1/resources`, Toto's key has
`resources:read`) is stored for Annum's markets only (`RESOURCE_MARKETS` in
housing-sync: the OR five, MN Stearns/Benton/Sherburne, CA Orange) in
`range_resources` (migration 0026), one county x category a day, by
`housing-sync?sync=resources` from the sync-listings workflow.
`web/range-resources.js` keeps housing-related categories (housing,
shelter, utilities always; financial, navigation, legal, veterans, DV,
seniors, disability only when the listing mentions housing or bills), drops
ones already researched (same name as a program or administrator, or the
agency at the start of an administrator cell), names an organisation's
several listings by service, and turns
each into a program with no structured rules (so never "likely") and a
confidence of High / Medium / Low from how complete it is: what it offers,
who qualifies, how to reach them, address/hours, how to get in, reviewed in
the last year (zack, 2026-12-21: confidence, not verified). The matcher's
note for them is `rangeNote()`. `fetchProgramCatalogue()` merges them, so the
screener, hub, Matches and Ask Toto all see them.

## Affordable properties (waitlists)

`data/affordable_properties.csv` (built by `scripts/build_affordable.py` from
Range Lab's affordable rental databases for OR and MN, statewide: general and
mixed-income properties; referral-only, in-development and possibly-expired
ones are left out; Range has no Orange County database yet) loads into
`affordable_properties` (migration 0022, public read) via the load-affordable
workflow. `web/affordable.js` screens them for renters against HUD-MFI at the
property's income tier (max % in its unit mix, else 80% for HUD/USDA/public
housing, 60% for tax credit): unknown tier or income = "possible", income
above 110% of the limit is left out. Results show them in "Affordable
apartments you could apply to" with the 2-3 year waitlist note, which also
appears as a step on voucher/Section 8/public housing programs.

## Accounts (optional)

Signing in is never required: the screener works anonymously and saves nothing
without an account, and the intro's privacy line must keep saying so.
The Toto hub (`/hub/`, the profile-first redesign, now Home) works for guests
too (zack, 2026-12-20, replacing the 19 Dec "requires an account"): a guest
gets real matches and a plan kept only in this tab's sessionStorage, no profile
writes and no assistant calls (`saveToProfile()` is a no-op signed out); an
account is asked for only to keep the plan, chat with the assistant, sign or
apply. Signed in, Toto never asks anything the profile holds,
including a saved "no" (`knownCircumstances()` in `web/hub/flow.js`); follow-up
answers are written straight to their profile field. Setup is typed and read on the device
(`web/hub/understand.js`; the AI only gets a sentence it can't read). Every
answer is also read against every open question (`readEverything()`), and
`inferFromProfile()` fills what the rest of the profile says, so nothing said
once is asked again. The anonymous screener at
`/` is unchanged until the old pages are retired. Accounts
add a saved profile, matches computed from it, and saved/recently-viewed items.
Pages are `/login/`, `/signup/`, `/forgot-password/` (also the set-a-new-password
step), `/profile/`, `/dashboard/`.

- **Security lives in RLS** (`0016_user_accounts.sql`), not the JavaScript:
  every policy on `profiles`, `saved_opportunities`, `viewed_opportunities` is
  scoped to `auth.uid()`. `requireAuth()` is a courtesy redirect, not a gate.
- **`auth.js` speaks to Supabase Auth over REST** rather than shipping
  supabase-js, keeping the site dependency-free; it owns session storage and
  token refresh. Because the session is in `localStorage`, nothing on these
  pages may ever use `innerHTML` with user- or server-supplied text.
- **A saved profile replaces the questionnaire, it does not sit beside it.**
  `app.js` reads the profile BEFORE rendering anything (`startFromProfile()`),
  showing `#profile-boot` meanwhile so the wizard never flashes up: complete
  goes straight to `/dashboard/`, partial opens the wizard prefilled with only
  the missing steps (`stepsSatisfiedBy()` drops the rest via `questionSteps()`)
  and writes the new answers back, empty falls through to the ordinary
  questions. `?new=1` forces a blank questionnaire; a share hash or an
  in-tab session still wins over the profile. Never re-ask a saved answer.
- **One profile, one matcher.** `profileToAnswers()` converts a profile row
  into the wizard's `answers` shape so `matcher.js` serves both paths;
  `profile-match.js` only formats the verdict into
  `{matchType, score, matchedCriteria, missingCriteria, failedCriteria,
  explanation}`. Never build a second matching path.
- **The profile asks only what changes matching.** Age is a band (the only
  thresholds any program uses are 24/60/62/65), and the sensitive circumstance
  flags are excluded from the completion score so nobody is pressured into
  disclosing a disability or a crisis to reach 100%.
- **Requires one Supabase setting:** the deployed `/forgot-password/` URL must
  be in Authentication → URL Configuration → Redirect URLs (production and
  `/staging/`), or reset links arrive tokenless.

## Data loading

`scripts/load_data.py` runs in the load-data workflow (inputs: csv_path,
state). Matrices live in `data/`. The MN matrix's upstream is the user's
Google Sheet MASTER (Drive fileId `1SjK1rQfjF6U8rNepbwjATkq4jZgGLfBxpsiUyRAghA0`,
tab "Researched Programs", headers on row 2, export arrives base64); 13
repo-side cell fixes must be re-applied after every fresh export until the
user pastes them into the sheet. Directory rows are held inactive via
INACTIVE_PATTERNS ("not an assistance programme", "organisation profile").

The eligibility tracker (Google Sheet `1arI45RHS8IXVEObMLHELsgKVyHKaIUwX-mZN78HAMzw`,
tabs Minnesota / Oregon / Orange County, headers on row 2) is merged in with
`scripts/merge_tracker.py <tab.csv> <matrix.csv|-> <out.csv>`: rows already in
a matrix keep the matrix's version (it carries the hand fixes), same-programme
rows under another id are skipped (`SAME_AS`), and unresearched `RANGE-*`
directory listings are left out unless `--include-leads` (then labelled NOT
VERIFIED). Orange County (state `CA`, area `CA-ORANGE`, `CA-SMI` from CSD's
LIHEAP table, migration 0021) loads from `data/Orange_County_Housing_Matrix.csv`;
its "negative rows" (a search that found nothing) load inactive. Its voucher
programs fall back to HUD-MFI until the OC housing authorities' own tables are
loaded.

## Design canvas

The editable design canvas is a Claude artifact:
https://claude.ai/code/artifact/1eb6ec62-f46a-46d1-a0a8-ebefb32c57ed
Artboard sources are in `design/canvas/` — edit those, then re-seed and
republish with the `/design` skill (keep contract 0.1.31 and the 🖌️ favicon;
republish to the same artifact URL). Keep the canvas in sync with what ships.

## Design standards (Range Lab design team)

Claude works here as a senior product design and UX/UI engineering team.
Detailed workflows live in skills; this section is the standard.

- **Setup:** the `range-design-team` plugin (in `plugins/`, listed by this
  repo's `.claude-plugin/marketplace.json`, enabled in `.claude/settings.json`)
  supplies the agents and reusable skills; Range-specific rules are in the
  project skill `range-design-system`. Install steps: `plugins/range-design-team/README.md`.
- **One design system.** Read `range-design-system` before any UI work and
  extend its tokens and components. A new visual style, palette, typeface or
  component family needs zack's approval.
- **Major design tasks follow `design-process`:** research -> exploration ->
  approval (stop and wait) -> implementation -> independent critique ->
  browser testing at 390 / 768 / 1280 px, light and dark -> accessibility
  review (WCAG 2.2 AA) -> revision. Small visual fixes may skip to
  implementation but still get browser testing and an accessibility check.
- **Visual work never changes** business logic (matcher rules, ranking,
  eligibility), permissions/RLS/auth, edge functions, data files or database
  schemas without zack's explicit approval of that specific change.
- **Evidence from the rendered UI.** Use Playwright (the `design-qa` capture
  script) to screenshot and inspect real journeys, not just page loads, with
  test households only. Look at the screenshots before claiming anything.
- **Taste:** clarity, professional typography, strong information hierarchy,
  efficient workflows, accessibility, cohesive Annum/Range branding. Avoid
  generic AI aesthetics: unnecessary cards, excessive rounded corners,
  decorative gradients, unnecessary text, inconsistent spacing.
- **Don't overwrite** existing configuration, tokens or docs without reading
  them first and stating what changes.

## V2: Ask Toto (assistant + intake), branch `v2`

- **One matcher still.** `toto-assistant` screens by importing
  `web/matcher.js` + `profileToAnswers` (see `toto-assistant/screen.ts`);
  never add a second rules engine. Programs with no structured rule
  (`hasUsableRules`) or `NOT VERIFIED` confidence are never "likely" and show
  as "Other resources that may help".
- **Provider switch** (`AI_PROVIDER` secret): Claude by default
  (`claude-haiku-5-5` for testing, `ANTHROPIC_MODEL` overrides);
  `openrouter` routes the same Anthropic-shaped loop through
  `toto-assistant/openrouter.ts` (default `openrouter/free`). Free tiers may
  train on prompts: test households only, never real applicants.
- **Redaction first** (`toto-assistant/redact.ts`): before storage, logs,
  tools and the Anthropic request. The model has no tool that approves or
  sends; approval is a button bound to the preview hash and the account's
  own email.
- **Action cards** (phase 4, zack 2026-12-20 chose "tap only for private
  details"): `update_profile` saves ordinary fields straight away, but
  `PRIVATE_PROFILE_FIELDS` (disability, crisis, veteran, pregnancy, at risk of
  homelessness) come back as a `profile` action the person taps; without
  consent `get_profile` hides their saved values. `suggest_plan_add` and
  `suggest_plan_status` only return `plan_add` / `plan_status` actions. The
  turn returns `actions[]`; `web/action-cards.js` renders them in the hub and
  on Talk to Toto and writes as the person after the tap. The app sends
  `local_date` so "call back Monday" resolves. Redaction also removes typed
  phone numbers and birth dates.
- **Intake tables key on stable ids** (`0017_intake.sql`): load_data.py
  deletes and reinserts programs and forms, so nothing there may cascade
  from `programs`. Clients only READ applications/actions/chat; the
  functions write with the service role after `requireUser`.
- **Field maps** live in `data/form_field_maps/*.json`, checked against the
  real PDF by `scripts/audit_forms.py`; SSN/account/DOB/signature fields are
  never prefilled. A field the PDF reuses across rows (EAP's `Veteran 1`) or
  that means something else than its name (`Rent home`) is left blank.
- **E-signatures** (`0018_esign.sql`, `toto-intake/sign.ts`, `web/signature.js`,
  zack 2026-12-18): each person signs one **"ROI and E-signature release"**
  (drawn or typed) on their profile or in Toto the first time; then each
  approved form is signed only by its own click ("Sign with my signature on
  file"), stamped at `SIGNATURE_SPOTS` with an audit page, and saved beside
  the unsigned copy. The wording lives in `web/release-text.js`; changing it
  means bumping `RELEASE_VERSION` (everyone re-signs). Draft wording — needs
  legal review before real applicants.
- **Saved form answers** (`0019_form_answers.sql`, zack 2026-12-18: "every doc
  filled out should be saved to the profile and any info inputted saved for the
  next one"): a form's non-sensitive blanks that map to an `ANSWER_FIELDS` key
  (`web/form-answers.js`: address, mailing, landlord, utility companies) are
  asked on the review screen; `toto-intake/answers` saves them to
  `profiles.form_answers` and re-prepares the draft. They never count toward
  completion and the model sees only which keys are saved, not values. The
  profile shows them (editable) plus "Your documents" (every approved form).
- **Smarter results** (`web/insights.js`, zack 2026-12-18): `screenAll()` in
  matcher.js returns results plus `questions` and `nearMisses`. Ranking: open
  today first (status dates are read against today, since status text goes
  stale; closed programs sort last with their reopen date, never hidden),
  emergency help first for someone in crisis, then fit, verdict, tested, form,
  open checks, benefit size. Bundles (EAP award unlocks Xcel/GAP; EAP
  crisis/repair and NED vouchers share an application) sit after their
  partner. `bestQuestions()` ranks follow-ups by how many programs one answer
  settles; near misses are income-only exclusions within 35% of the limit.
- **Copy panel** (`web/copy-answers.js`, zack 2026-12-18): programs whose
  `program_delivery.route` is `link` (application on the agency's own site)
  get "Apply online" plus the person's answers, each one tap to copy, in the
  results dialog and the dashboard dialog. Toto never fills or submits another
  site's form; the panel lists only stored, non-sensitive answers (never
  disability/crisis flags, SSN, DOB, accounts). `fetchProgramCatalogue()` sets
  `program.apply_link`. Step 4 "I applied" writes `applied_programs`
  (`0020_applied_programs.sql`, own-row RLS, no FK to programs so data reloads
  never erase it); the dashboard card shows an "Applied <date>" tag.
- **Fewest questions** (zack 2026-12-18): `questionImpact()` in matcher.js
  re-screens every program as if each unconfirmed circumstance were "yes" and
  counts what it would settle, boost or touch for this person's area and needs.
  The screener's circumstances step hides boxes that change nothing (crisis and
  unhoused always stay, first) and orders the rest by impact; `screenAll()`'s
  `questions` (Ask Toto's ask_next, the results "sharpen" notice) come from
  `rankQuestions()`. Simulated over 270 MN/OR households: 7.2 boxes -> 5.0 (MN),
  3.9 (OR). Orange County CA has no programs loaded yet.
- **Ranking quality** (2026-12-19): programs only for existing voucher
  holders (FSS, portability, voucher homeownership; `requiresExistingVoucher()`
  reads the rule text) are never "likely", say so, and sort after everything
  else open; advice/education/legal/listing programs (`isGuidanceOnly()`,
  read from the category) sort after direct help with the same fit.
- **When you move in** (zack 2026-12-18): someone finding a rental (without
  utility or staying help) also gets a "When you move in" section of the
  utility programs their area offers, screened as a new tenant with the account
  in their name (`moveInPrograms()`/`tenantAnswers()` in matcher.js,
  `matchMoveIn()` for the dashboard). No extra question; shutoff/crisis-only
  programs appear there only for someone in a crisis.
- **housing-search stays anonymous** (zack's decision, 2026-12-18): hardened
  with publishable-key, state, origin and rate checks, not Verify JWT.
- Tests: `deno test --allow-env --allow-read tests/ supabase/functions/`,
  `pytest scripts/tests`, `scripts/test_migrations.sh` (local Postgres).

## Open items

JHCDC call about its 2025 table (issue #2); paste the 13 MN cell fixes into
the MASTER sheet; tenure research for 6 OR programs; agency intake-script
outreach; MN rental programs to come later by design. OR-SMI (FFY2026) expired
2026-09-30, so Oregon SMI programs show income as "check" until FFY2027
figures are loaded.
