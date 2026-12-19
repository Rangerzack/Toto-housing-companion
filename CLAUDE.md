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

## Landing page

The first screen is the **intro step of `web/index.html`**, grown into a full
landing page — not a separate document. That is deliberate: a share link
(`#a=…`) still opens straight on the results, `startFromProfile()` still runs
first for a signed-in visitor, and "Find programs for me" is the same
`data-action="next"` button the intro always had, so the wizard, its history
entries and its saved session are untouched. Everything below the hero is
lazy: the quick check mounts on idle, the map waits for an IntersectionObserver.

- **`landing.js`** orchestrates and owns the two ways in. `startWizard(answers,
  {satisfied})` in `app.js` is the only door: `satisfied` names the steps the
  handoff already answers, which `questionSteps()` then drops, reusing the
  saved-profile skip machinery rather than adding a second one.
- **`quick-check.js`** is a preview, never a second matcher. It builds the
  wizard's own `answers` shape and calls the same `screenPrograms()` with the
  same published limits. "Strong fit / Likely match / Worth a call" are read
  off the matcher's verdict and its `fit` array — never a score we invented.
  Each situation carries TWO shapes: `match` (broad, because `help` is a hard
  category gate and narrowing it on a guess hides programs) and `ask` (narrow,
  what the questionnaire is pre-ticked with). "Renting now" must never
  pre-tick "Staying in my home", which the wizard describes as facing eviction.
- **`property-map.js`** draws the map. Pins are towns, they are real
  `<button>`s a keyboard can reach, and the page says out loud that a pin is
  the town and not the address.
- **`tile-layer.js`** is the optional real basemap: our own slippy-tile grid,
  no Leaflet and no MapLibre, because all this map needs is a fixed view of
  one region. It deliberately does NOT pan or zoom; if that is ever wanted,
  that is the moment to take on MapLibre and OpenFreeMap's vector tiles rather
  than growing this. **Tiles are Web Mercator and `geo.js` is
  equirectangular** — when tiles are on, pins MUST be placed by
  `projectorFor()`, or they land in the wrong towns.
- **`BASEMAP` in `config.js` ships as `url: null`**, so what deploys is the
  dependency-free SVG locator: no API key, no third-party request on the first
  page somebody in a crisis loads. Setting a URL adds street context under the
  same pins; if the tiles fail, the map reverts to the locator on its own and
  the attribution stays hidden, because crediting a basemap that never loaded
  would be a lie. The provider comment in `config.js` records why each free
  option was or was not usable — that list goes stale, so re-check it rather
  than trusting it. Town-level pins carry a halo: over a crisp street map a
  hard dot reads as a building, and the feed gives us the town, not the
  address.
- **`geo.js`** holds the town coordinates. `scripts/check_geo.mjs` (and the
  check-geo workflow) fails if a town is missing, outside its state, or more
  than 32 miles from its nearest county-mate — the rule is neighbourliness,
  not distance-to-centroid, because Klamath County is 100 miles long. A town
  with no coordinate is LISTED WITHOUT A PIN, never hidden.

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

Crisis is read from the PROGRAMME (`servesCrisis()`), never from what the
person ticked — someone fleeing violence at 2am has not necessarily checked a
box, and a 24/7 line they qualify for must not be hidden because of it.

The palette moved to a warm ground (`--paper #f3efe8`) with white cards and a
slightly deeper accent (`#c8294f`, which raises white-on-accent from 4.91:1 to
5.40:1); dark mode is warm near-black with the accent lifted to `#ee5c7b` and
`--on-primary` flipped to near-black, since white on it reaches only 3.25:1.

## Screener flow (as shipped)

Q3 is multi-select (`answers.help` array: rental | staying | buying |
utility); rent-or-own is asked only when staying is picked, other needs imply
tenure. A not-stably-housed checkbox on the circumstances step widens tenure
matching and implies the crisis box. Results: compact uniform cards (never
truncate, benefit always visible), 4 per category section behind Show-more,
details in a native `<dialog>` (facts left, action rail right) — cards never
expand in place. Share links encode answers in the `#a=` hash (7 or 8
parts; the 8th is bedrooms, absent on legacy links).

## Rental listings (Range Lab API)

Picking "Finding a rental" adds a bedrooms question and opens the results
with an **Available rentals** section: live listings from Range Lab's
Housing Data API, fetched through the `housing-search` Supabase edge
function (`supabase/functions/housing-search/`) so the private `rl_live_…`
key never ships to the browser. The function holds `HOUSING_API_URL` and
`HOUSING_API_KEY` as Supabase secrets and follows `{data, meta.total}`
pagination to 500 rows; the deploy-functions workflow ships it (needs the
`SUPABASE_ACCESS_TOKEN` repo secret). `web/housing.js` (no DOM, testable
alone) normalizes and screens listings; the API has no county field, so
`CITY_COUNTIES` in `web/config.js` maps cities to counties — unmapped
cities are shown, never hidden, per the no-hard-exclusion rule. A broken
listings feed degrades to an inline note; it never blocks program results.

## Affordable properties (waitlists)

`data/affordable_properties.csv` (built from Range Lab's affordable rental
databases for OR and MN, Toto counties only) loads into
`affordable_properties` (migration 0022, public read) via the load-affordable
workflow. `web/affordable.js` screens them for renters against HUD-MFI at the
property's income tier (max % in its unit mix, else 80% for HUD/USDA/public
housing, 60% for tax credit): unknown tier or income = "possible", income
above 110% of the limit is left out. Results show them in "Affordable
apartments you could apply to" with the 2-3 year waitlist note, which also
appears as a step on voucher/Section 8/public housing programs.

## Accounts (optional)

Signing in is never required: the screener works anonymously and saves nothing
without an account, and the intro's privacy line must keep saying so. Accounts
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
