import { openness, benefitValue, isUrgentHelp, bundles, bestQuestions, QUESTIONS } from './insights.js?v=__BUILD__';
// ---------------------------------------------------------------------------
// Matching engine
// ---------------------------------------------------------------------------
// The source matrix records eligibility rules as free-text prose written by
// researchers, not as structured flags. "None (priority only: age 60+)" means
// there is NO age requirement; "Not specified in program materials reviewed"
// means nobody could confirm one either way. Naive keyword matching would read
// both as age restrictions and wrongly turn people away.
//
// So this engine only hard-excludes on fields it can trust:
//
//   * county          — a real relational table (program_counties)
//   * ami_min/ami_max — real numbers
//   * eligible_tenure — semi-structured, small controlled vocabulary
//
// Everything else is a soft signal: a program is excluded on a prose rule only
// when the text affirmatively states a requirement the person doesn't meet.
// When a rule is ambiguous the program stays in the results with a plain
// "worth checking" note, because a false exclusion costs someone housing help
// while a false inclusion costs them a phone call.

// How far over a published limit someone's GROSS income can be before the
// program is ruled out. The figure typed into the wizard is a rough annual
// estimate, and programs measure income their own way — some count only the
// most recent month (Minnesota's EAP), some count different household
// members, and HUD programs apply deductions when setting the rent share.
// A figure modestly over the line is therefore a prompt, not an exclusion.
const OVER_LIMIT_MARGIN = 1.1;

const money = (amount) =>
  `$${Math.round(amount).toLocaleString('en-US')}`;

const NO_REQUIREMENT_PATTERNS = [
  /^\s*$/,
  /^\s*(no|none|n\/a)\b/i,
  /^\s*not\b/i, // "Not specified...", "Not explicitly, but..."
  /priority only/i,
  /voluntary demographic/i,
];

const REQUIREMENT_PATTERNS = [/^\s*yes\b/i, /\bmust\b/i, /\brequired?\b/i];

// "QUALIFYING: 65 years of age or older" / "62 or older QUALIFIES" — one of
// several routes into the program, any single one of which is enough. These
// are not requirements: someone who qualifies through disability must not be
// demoted for leaving the veteran box unticked. All of a program's qualifying
// rules are pooled and satisfied together by any one matching circumstance.
// (The deliberately narrow pattern skips prose like "households qualify
// without FSS participation", which is an exemption note, not a route.)
const QUALIFYING_PATTERN = /^\s*qualifying\b|\bqualifies\b/i;

/**
 * Reads a prose rule field.
 * @returns {'required'|'not-required'|'qualifying'|'unknown'}
 */
export function readRule(text) {
  const value = (text || '').trim();
  if (NO_REQUIREMENT_PATTERNS.some((re) => re.test(value))) return 'not-required';
  if (QUALIFYING_PATTERN.test(value)) return 'qualifying';
  if (REQUIREMENT_PATTERNS.some((re) => re.test(value))) return 'required';
  return value ? 'unknown' : 'not-required';
}

/**
 * Which median a program measures income against.
 *
 * Mixing these up is a silent, consequential error: 60% of Oregon's STATE
 * median for a two-person household is $50,194, while Josephine County's 60%
 * AREA median is $40,140 — testing a utility applicant against the county
 * figure wrongly rejects them.
 *
 * The answer comes from program_income_rules, which load_data.py derives from
 * each program's own income-standard text. Category is only a fallback for
 * programs with no rule row, and it is not reliable on its own: the RVAR/OAR
 * homebuyer program is categorised Down Payment Assistance but tests against
 * "the State of Oregon Median Income Limit".
 */
export function standardForProgram(program) {
  const declared = program.income_rule?.standard_id;
  if (declared) return declared;
  // Utility programs are LIHEAP-style and test against their OWN state's
  // median (pilot readiness REGION-1: this used to be OR-SMI for every
  // state, so a Minnesota or California utility program with no rule row
  // would have been measured against Oregon's figures).
  if (program.category === 'Utility Reduction') {
    const state = program.state_code || program.program_counties?.[0]?.state_code || 'OR';
    return `${state}-SMI`;
  }
  return 'HUD-MFI';
}

/**
 * Resolves the dollar limit a program tests against.
 *
 * `lookup(standardId, tierPct, householdSize)` returns a published figure or
 * null. Only 30/50/60/80 are published; a program written against a tier we
 * don't hold (100%, 115%, 70%) is scaled from the nearest one and marked
 * approximate, so callers know not to exclude anyone on it.
 *
 * @returns {{amount: number, approximate: boolean}|null}
 */
export function resolveLimit(lookup, standardId, tierPct, householdSize, proportional) {
  const exact = lookup(standardId, tierPct, householdSize);
  if (exact != null) return { amount: exact, approximate: false };

  for (const anchor of [100, 80, 60, 50, 30]) {
    const value = lookup(standardId, anchor, householdSize);
    if (value != null) {
      // Scaling is exact for standards defined as percentages of one base:
      // 200% FPG is exactly twice the guideline, 60% SMI exactly 1.2x the 50%
      // figure. HUD's AMI tiers are each computed separately with their own
      // caps, so scaling between them is an estimate and must not exclude.
      return {
        amount: (value / anchor) * tierPct,
        approximate: !proportional?.has(standardId),
      };
    }
  }
  return null;
}

// What kind of help a program provides, read from its category. Oregon's
// categories are a clean set of three; Minnesota's are free text ("Utility
// crisis fund - county cash grant", "Home repair - deferred forgivable loan"),
// so this tests for words rather than exact values.
const HELP_PATTERNS = {
  utility: /utility|energy|heat|water|sewer|electric|gas|weatheriz/i,
  housing: /rent|housing|shelter|homeless|stabili|down payment|homebuyer|home ?ownership|home repair|mortgage|rehabilitation/i,
};

/**
 * Whether a program belongs to the kind of help someone asked for.
 *
 * The three paths do not filter symmetrically, because they are not
 * symmetric problems:
 *
 *   utility  — utility programs only. The person named the bill.
 *   finding  — housing programs only. A gas discount does not find anyone a
 *              home, so leaving those in is just noise.
 *   staying  — BOTH. A shutoff notice is one of the things that costs people
 *              their housing, so utility help belongs in this answer. St.
 *              Cloud shows why: its matrix is overwhelmingly utility-
 *              categorised, and filtering them out left someone asking how to
 *              keep their home with a single result.
 *
 * Programs whose category matches neither pattern — generic emergency funds,
 * referral desks — are never filtered out. An unclassifiable category is
 * missing information, and missing information does not exclude anyone.
 */
function matchesHelpType(category, needs) {
  if (!needs || !needs.length) return true;

  const text = category || '';
  const isUtility = HELP_PATTERNS.utility.test(text);
  const isHousing = HELP_PATTERNS.housing.test(text);
  if (!isUtility && !isHousing) return true;

  // "Staying in my home" spans housing AND utilities — a shutoff notice is
  // one of the things that costs people their housing. A program matching
  // ANY picked need stays in.
  if (isUtility && (needs.includes('utility') || needs.includes('staying'))) return true;
  if (isHousing && (needs.includes('rental') || needs.includes('staying') || needs.includes('buying'))) return true;
  return false;
}

function matchesTenure(eligibleTenure, situations) {
  // Utility- or healthcare-only visits imply no situation at all, so nothing
  // is filtered on tenure.
  if (!situations || !situations.length) return 'match';

  const raw = (eligibleTenure || '').toLowerCase();
  if (!raw.trim()) return 'unknown';

  // Strip "prospective homeowner" first so it can't satisfy a test for someone
  // who already owns their home.
  const withoutProspective = raw.replace(/prospective homeowner/g, '');

  const isRenter = /renter/.test(raw);
  const isOwner = /homeowner/.test(withoutProspective);
  // The eligibility tracker words buyers several ways ("Homebuyer",
  // "Prospective homebuyers", "Renter becoming owner", "Must not currently own
  // a home"); reading only "prospective homeowner" excluded every one of them.
  const isBuyer =
    /prospective home(?:owner|buyer)|first-time|homebuyer|becoming (?:an? )?(?:home)?owner|moving to (?:home)?ownership|not currently own/.test(raw);
  const isUnhoused = /homeless|unstably housed|transitional|unhoused/.test(raw);

  // A program matching ANY of the person's situations stays in.
  let best = 'no-match';
  for (const situation of situations) {
    let verdict = 'unknown';
    switch (situation) {
      case 'renting':
        verdict = isRenter ? 'match' : 'no-match';
        break;
      case 'homeowner':
        verdict = isOwner ? 'match' : 'no-match';
        break;
      case 'buying':
        verdict = isBuyer ? 'match' : 'no-match';
        break;
      case 'unhoused':
        // Rent-support programs routinely move people from unhoused into a
        // tenancy, so they stay in play rather than being filtered out.
        verdict = isUnhoused ? 'match' : isRenter ? 'unknown' : 'no-match';
        break;
      default:
        verdict = 'unknown';
    }
    if (verdict === 'match') return 'match';
    if (verdict === 'unknown') best = 'unknown';
  }
  return best;
}

// Whether a program has eligibility rules the matcher can actually test.
//
// A program reaches "likely" only by passing real tests. A row whose
// structured columns are all empty — eligibility researched only as a prose
// summary, or not at all — has nothing to test, so "nothing rules this out"
// would be a hollow verdict. Such programs still show (they are resources
// worth a call, and missing information never excludes) but say plainly that
// their eligibility details are not on file. "None" counts as a rule: it is a
// researched answer that there is no requirement.
const STRUCTURED_RULE_FIELDS = [
  'ami_min', 'ami_max', 'eligible_tenure', 'veteran_rule', 'age_rule',
  'disability_rule', 'children_rule', 'crisis_required', 'first_time_buyer',
  'utility_required',
];

export function hasUsableRules(program) {
  if (program.income_rule) return true;
  const eligibility = program.eligibility || {};
  return STRUCTURED_RULE_FIELDS.some((field) => {
    const value = eligibility[field];
    return value != null && String(value).trim() !== '';
  });
}

// Range leads and other rows nobody has checked against a primary source are
// loaded with verification.confidence 'NOT VERIFIED…'. Their rules, if any,
// are unchecked, so they never count as tested.
export function isVerified(program) {
  return !/^\s*not verified/i.test(program.verification?.confidence || '');
}

// Programs only open to people already in another program (Family
// Self-Sufficiency, voucher portability, voucher homeownership): a person
// without a voucher can't use them, so they stay visible but say so and sort
// after everything they could apply for today. Read from the rule text, since
// every market words it differently.
const VOUCHER_PREREQ = /must already (?:be|hold|have)|already hold|current (?:hcv|voucher|section 8)|existing voucher|current voucher holders/i;
export function requiresExistingVoucher(program) {
  const e = program.eligibility || {};
  return VOUCHER_PREREQ.test([e.income_standard, e.eligible_tenure, e.summary].filter(Boolean).join(' '));
}
export const VOUCHER_PREREQ_NOTE = 'Only for people who already have a housing voucher (Section 8) or live in public housing — skip it if you don\'t.';

// Advice, education, legal help and listings rather than money, a subsidy or
// a unit. Worth knowing about, but direct help ranks ahead of them.
const GUIDANCE_CATEGORY = /counsel|education|fair housing|legal (?:aid|services)|locator|not a subsidy|\(not a|budget billing|installment|payment arrangement/i;
export function isGuidanceOnly(program) {
  return GUIDANCE_CATEGORY.test(program.category || '');
}

export const NO_RULES_NOTE = 'Eligibility details not on file — contact them to check.';
export const UNVERIFIED_NOTE = 'Not yet verified — confirm the details with them.';

// Circumstances the person can tell us about, paired with the prose column
// that would gate on them.
const CIRCUMSTANCE_RULES = [
  { key: 'veteran', field: 'veteran_rule', label: 'veteran status' },
  { key: 'senior', field: 'age_rule', label: 'the age of household members' },
  { key: 'disability', field: 'disability_rule', label: 'a household member with a disability' },
  { key: 'children', field: 'children_rule', label: 'children in the household or pregnancy' },
  { key: 'crisis', field: 'crisis_required', label: 'an eviction, shutoff, or displacement crisis' },
  { key: 'firstTimeBuyer', field: 'first_time_buyer', label: 'first-time homebuyer status' },
  { key: 'utilityAccount', field: 'utility_required', label: 'a utility account in your name' },
];

/**
 * Scores one program against the wizard answers.
 * @returns {{verdict: 'likely'|'possible'|'excluded', checks: string[], reason: string|null}}
 */
export function evaluateProgram(program, answers, lookup, proportional) {
  const checks = [];
  // The other half of the explanation. `checks` says what still needs
  // confirming; `matched` says what already lines up, so a result can tell
  // someone why it is there rather than only what is missing. The screener
  // ignores this field; the profile dashboard shows it.
  const matched = [];
  // Which answer would settle each check (an insights.js QUESTIONS key), or
  // null when no answer can (unpublished limits, unverified records). Kept in
  // step with `checks`, so bestQuestions() can tell which questions settle
  // the most programs.
  const open = [];
  const note = (text, key = null) => { checks.push(text); open.push(key); };
  const eligibility = program.eligibility || {};

  // --- County (hard) ---------------------------------------------------
  // Matched on county AND state. Oregon and Minnesota both have a Douglas
  // County, so a name alone would show Minnesota programs to Oregon residents.
  const inState = (program.program_counties || [])
    .filter((c) => !c.state_code || c.state_code === answers.state)
    .map((c) => c.county);

  // The local area can name several counties; serving any of them keeps the
  // program in. (answers.county remains as a single-county fallback for old
  // saved sessions and share links.)
  const wantedCounties =
    Array.isArray(answers.counties) && answers.counties.length
      ? answers.counties
      : answers.county
        ? [answers.county]
        : [];
  const servesCounty =
    wantedCounties.some((c) => inState.includes(c)) || inState.includes('Statewide');
  const countyUnspecified = inState.includes('Unspecified');
  const areaLabel =
    wantedCounties.length > 1
      ? `${wantedCounties.join(' or ')} counties`
      : `${wantedCounties[0]} County`;
  if (!servesCounty && !countyUnspecified) {
    return { verdict: 'excluded', checks, matched, reason: `Does not serve ${areaLabel}` };
  }
  if (!servesCounty && countyUnspecified) {
    note(`Service area isn't clearly documented — confirm they cover ${areaLabel}.`);
  } else if (wantedCounties.length) {
    matched.push(
      inState.includes('Statewide')
        ? 'Available anywhere in your state'
        : `Serves ${areaLabel}`,
    );
  }

  // --- Kind of help (hard, where the category is classifiable) ----------
  const needs = Array.isArray(answers.help) ? answers.help : answers.help ? [answers.help] : [];
  if (needs.length && !matchesHelpType(program.category, needs)) {
    return {
      verdict: 'excluded',
      checks,
      matched,
      reason: 'Helps with a different kind of need than the ones you picked',
    };
  }
  if (needs.length && program.category) {
    matched.push(`Provides ${String(program.category).toLowerCase()}, which is what you asked for`);
  }

  // --- Housing situation (hard, where documented) -----------------------
  // Every picked need implies its situations: seeking a rental implies
  // renting, buying implies a prospective buyer, and "staying in my home"
  // carries the rent-or-own answer.
  const situations = [];
  if (needs.includes('rental')) situations.push('renting');
  if (needs.includes('buying')) situations.push('buying');
  if (needs.includes('staying') && answers.situation) situations.push(answers.situation);
  // The not-stably-housed box only ever widens tenure matching, so it is
  // skipped when the list is empty — an empty list (utility-only visits)
  // already matches everything.
  const unhoused = Boolean(answers.circumstances?.unhoused);
  if (unhoused && situations.length) situations.push('unhoused');
  const tenure = matchesTenure(eligibility.eligible_tenure, situations);

  // Which of the person's confirmed circumstances this program is built
  // around — used to rank targeted programs (veteran services for a
  // veteran) above generic ones, and shown as a tag on the card.
  //
  // Homeless-serving is documented inconsistently: Maslow says it in
  // eligible_tenure ("unstably housed"), Rogue Retreat only in its crisis
  // rule ("already experiencing homelessness"), Hope House only in the
  // program name — so all three columns are read.
  const fit = [];
  const unhousedEvidence = [eligibility.eligible_tenure, eligibility.crisis_required, program.program_name]
    .join(' ')
    .toLowerCase();
  if (unhoused && /homeless|unstably housed|transitional|unhoused|shelter/.test(unhousedEvidence)) {
    fit.push('unhoused');
  }
  if (tenure === 'no-match') {
    return { verdict: 'excluded', checks, matched, reason: 'Serves a different housing situation' };
  }
  // A utility-only visit implies no situation, so tenure normally filters
  // nothing. But when the person HAS told us whether they rent or own (a saved
  // profile always carries it), a program documented for the other tenure is
  // a real conflict, not missing information: a renter should not be offered
  // a homeowners-only furnace repair. Only a documented conflict excludes;
  // undocumented tenure still keeps the program, with no extra caveat.
  if (!situations.length && answers.situation &&
      matchesTenure(eligibility.eligible_tenure, [answers.situation]) === 'no-match') {
    return { verdict: 'excluded', checks, matched, reason: 'Serves a different housing situation' };
  }
  if (tenure === 'unknown') {
    note('Confirm the program serves your housing situation.');
  } else if (tenure === 'match' && situations.length) {
    matched.push('Serves people in your housing situation');
  }

  // --- Income (hard, against published dollar limits) --------------------
  // The tier comes from program_income_rules first. For the Minnesota programs
  // the AMI columns read "N/A (uses State Median Income, not AMI)", so
  // eligibility.ami_max is null and the only statement of the threshold is the
  // one the loader parsed out of the prose. Reading eligibility alone left
  // every SMI- and FPG-tested program with no income test at all.
  const rule = program.income_rule || {};
  const pick = (ruleValue, eligibilityValue) => {
    const value = ruleValue != null ? ruleValue : eligibilityValue;
    return value == null ? null : Number(value);
  };
  const amiMax = pick(rule.tier_max_pct, eligibility.ami_max);
  const amiMin = pick(rule.tier_min_pct, eligibility.ami_min);
  const standardId = standardForProgram(program);

  const limit = amiMax
    ? resolveLimit(lookup, standardId, amiMax, answers.householdSize, proportional)
    : null;

  if (amiMax && answers.income != null) {
    if (!limit) {
      // No current figure: never published for this area, or this year's
      // figures expired and the new ones aren't loaded yet (Oregon SMI after
      // 2026-09-30, pilot readiness OR-1). v_current_income_limits drops
      // expired rows, so an out-of-date limit can never produce a verdict.
      note(`Has an income limit (${amiMax}% of median). Toto doesn't have this year's figure for your area yet, so ask the program what the current limit is.`);
    } else if (limit.approximate) {
      // Never exclude on a scaled figure; it isn't a published limit.
      if (answers.income > limit.amount) {
        note(`Your income may be above this program's ${amiMax}% limit — the exact figure isn't published for your area, so it's worth asking.`);
      }
    } else if (answers.income > limit.amount * OVER_LIMIT_MARGIN) {
      // Kept for "near misses": how far over, and whether one more person in
      // the household would bring them under (limits rise with size).
      const bigger = resolveLimit(lookup, standardId, amiMax, answers.householdSize + 1, proportional);
      return {
        verdict: 'excluded',
        checks,
        matched,
        reason: `Household income is above the program limit of ${money(limit.amount)} for a household of ${answers.householdSize}`,
        income: {
          limit: limit.amount,
          over: answers.income - limit.amount,
          biggerHouseholdLimit: bigger && !bigger.approximate ? bigger.amount : null,
        },
      };
    } else if (answers.income > limit.amount) {
      // The annual figure typed here is an estimate, and programs measure
      // income their own way — different windows, different members counted.
      // Being modestly over on that basis is not a decision, so it is a
      // prompt, not a cut.
      note(`Your income is a little above the published limit of ${money(limit.amount)}, but programs measure income their own way — some count only your most recent month — so it's still worth applying.`);
    } else {
      matched.push(
        `Your income is within the published limit of ${money(limit.amount)} for a household of ${answers.householdSize}`,
      );
    }
  }

  // No published income test at all is itself worth saying: it is one of the
  // few things that can make a program a strong fit for someone whose income
  // rules others out.
  if (!amiMax && answers.income != null) {
    matched.push('No published income limit');
  }

  if (amiMin && answers.income != null) {
    const floor = resolveLimit(lookup, standardId, amiMin, answers.householdSize, proportional);
    if (floor && answers.income < floor.amount) {
      note(`This program also has a minimum income of about ${money(floor.amount)} — confirm you qualify.`);
    }
  }

  if (amiMax && answers.income == null) {
    note(
      limit && !limit.approximate
        ? `Income must be under about ${money(limit.amount)} for a household of ${answers.householdSize}.`
        : `Has an income limit (${amiMax}% of median) — check where your household falls.`,
      'income',
    );
  }

  // --- Prose circumstance rules (soft) ----------------------------------
  // Someone who is already unhoused satisfies any displacement requirement —
  // they won't tick a box about *becoming* displaced, but programs whose rules
  // read "at risk of eviction, or already experiencing homelessness" are
  // squarely meant for them.
  const circumstances = {
    ...(answers.circumstances || {}),
    crisis: Boolean(answers.circumstances?.crisis) || unhoused,
    // Someone who came here to pay a utility bill has a utility bill. Making
    // them tick the box as well produced a caveat on almost every Minnesota
    // result, since 28 of its 34 programs gate on the account.
    utilityAccount:
      Boolean(answers.circumstances?.utilityAccount) || needs.includes('utility'),
  };

  // Any-of qualifying paths are pooled across all of a program's rules:
  // matching ANY one path satisfies the whole group, and only when none
  // matches does the program get a single combined note.
  const qualifyingUnmet = [];
  const qualifyingKeys = [];
  let qualifyingMet = false;

  for (const { key, field, label } of CIRCUMSTANCE_RULES) {
    const state = readRule(eligibility[field]);
    const personHasIt = Boolean(circumstances[key]);

    // A program that gates on something this household actually has is a
    // targeted program, not just a non-conflict. The utility account is
    // excluded: it is implied on every utility visit, so it separates
    // nothing and is not a population.
    if (personHasIt && key !== 'utilityAccount' && (state === 'required' || state === 'qualifying')) {
      fit.push(key);
      matched.push(`Built for households with ${label}, which you told us applies`);
    }

    if (state === 'qualifying') {
      if (personHasIt) qualifyingMet = true;
      else { qualifyingUnmet.push(label); qualifyingKeys.push(key); }
      continue;
    }

    // A requirement the person has confirmed is a met criterion, and saying so
    // is the difference between "you appear to qualify" and a bare verdict.
    if (personHasIt && state === 'required' && key === 'utilityAccount') {
      matched.push('You have a utility account in your name, which this program requires');
    }

    // An unticked box is NOT a "no". The person may not have read that far,
    // may be unsure, or may not have thought it applied — and the question
    // itself promises that skipping one never counts against them. So a
    // requirement they haven't confirmed demotes the program to "possible"
    // and explains itself, rather than hiding it.
    //
    // Minnesota is why this matters: 28 of 34 programs require a utility
    // account and 17 require a crisis, so treating unticked as "no" left
    // someone who skipped the checkboxes with a single result.
    if (!personHasIt) {
      if (state === 'required') {
        note(`Only for households with ${label} — confirm this applies to you.`, key);
      } else if (state === 'unknown') {
        note(`May have requirements around ${label}.`, key);
      }
    }
  }

  if (!qualifyingMet && qualifyingUnmet.length) {
    note(
      qualifyingUnmet.length === 1
        ? `Qualifies through ${qualifyingUnmet[0]} — confirm this applies to your household.`
        : `Qualifies through any one of: ${qualifyingUnmet.join('; ')} — matching a single one is enough.`,
      // Any one route settles it; the first is the one asked about.
      qualifyingKeys[0],
    );
  }

  // Untested programs are never "likely": the notes go first so they lead the
  // card, and rulesOnFile/verified let callers group them as other resources.
  const rulesOnFile = hasUsableRules(program);
  const verified = isVerified(program);
  if (!verified) { checks.unshift(UNVERIFIED_NOTE); open.unshift(null); }
  if (!rulesOnFile) { checks.unshift(NO_RULES_NOTE); open.unshift(null); }
  const forVoucherHolders = requiresExistingVoucher(program);
  if (forVoucherHolders) { checks.unshift(VOUCHER_PREREQ_NOTE); open.unshift(null); }

  return {
    verdict: checks.length ? 'possible' : 'likely',
    checks,
    open,
    matched,
    fit,
    rulesOnFile,
    verified,
    forVoucherHolders,
    reason: null,
  };
}

const CONFIDENCE_RANK = { high: 0, medium: 1, moderate: 1, low: 2 };

function confidenceRank(program) {
  const raw = (program.verification?.confidence || '').toLowerCase();
  for (const [word, rank] of Object.entries(CONFIDENCE_RANK)) {
    if (raw.startsWith(word)) return rank;
  }
  return 3;
}

/**
 * Evaluates every program and returns the matches, best first.
 * `lookup(standardId, tierPct, householdSize)` resolves published dollar limits.
 * Same as screenAll(...).results.
 */
export function screenPrograms(programs, answers, lookup, proportional, options) {
  return screenAll(programs, answers, lookup, proportional, options).results;
}

// How far over an income limit still counts as a near miss worth showing.
const NEAR_MISS_RATIO = 1.35;

/**
 * Everything a results page needs from one screening:
 *   results     — matches, best first. Each carries `openness`, `benefit`,
 *                 `urgent`, and when it comes with another result
 *                 `bundledWith` ({parentId, how, note}) — such results sit
 *                 right after their partner, whose `bundles` lists them.
 *   nearMisses  — programs ruled out only by income, by a modest amount,
 *                 with what would change that (smallest gap first).
 *   questions   — the few questions that would settle the most "possible"
 *                 results (insights.bestQuestions).
 * `options.today` fixes the date for openness (tests).
 */
export function screenAll(programs, answers, lookup, proportional, { today = new Date() } = {}) {
  const results = [];
  const nearMisses = [];
  for (const program of programs) {
    const result = evaluateProgram(program, answers, lookup, proportional);
    if (result.verdict !== 'excluded') {
      results.push({
        program,
        ...result,
        openness: openness(program, today),
        benefit: benefitValue(program),
        urgent: isUrgentHelp(program),
        guidance: isGuidanceOnly(program),
      });
    } else if (result.income && answers.income <= result.income.limit * NEAR_MISS_RATIO) {
      const { limit, over, biggerHouseholdLimit } = result.income;
      const ways = [
        `Your income is about ${money(over)} a year over this program's limit of ${money(limit)}.`,
        biggerHouseholdLimit && answers.income <= biggerHouseholdLimit
          ? `If someone else lives with you (a household of ${answers.householdSize + 1}), the limit rises to ${money(biggerHouseholdLimit)} and you would be under it.`
          : null,
        'Programs measure income their own way, and some count only your most recent month. If your income has dropped lately, ask them.',
      ].filter(Boolean);
      nearMisses.push({ program, reason: result.reason, ratio: answers.income / limit, ways });
    }
  }

  // People facing a shutoff or eviction (or without a home) need what can
  // help now; their emergency programs lead.
  const inCrisis = Boolean(answers.circumstances?.crisis || answers.circumstances?.unhoused);
  const OPEN_ORDER = { open: 0, unknown: 1, closed: 2 };
  const verdictOrder = { likely: 0, possible: 1 };
  results.sort((a, b) => {
    // A program that can't take an application today can't help today: it
    // goes after every open one, with the date it reopens on its card.
    const byOpen = OPEN_ORDER[a.openness.state] - OPEN_ORDER[b.openness.state];
    if (byOpen) return byOpen;

    if (inCrisis) {
      const byUrgent = Number(b.urgent) - Number(a.urgent);
      if (byUrgent) return byUrgent;
    }

    // Programs built for who this household is come first — a veteran sees
    // veteran services at the top, even ahead of generic programs with
    // fewer open questions. The card's tag says why it ranked there.
    // Programs only for existing voucher holders can't help most people
    // who are asking; they go last among the open ones.
    const byPrereq = Number(Boolean(a.forVoucherHolders)) - Number(Boolean(b.forVoucherHolders));
    if (byPrereq) return byPrereq;

    const byFit = (b.fit?.length || 0) - (a.fit?.length || 0);
    if (byFit) return byFit;

    // Money, a subsidy or a home before advice and listings.
    const byDirect = Number(Boolean(a.guidance)) - Number(Boolean(b.guidance));
    if (byDirect) return byDirect;

    const byVerdict = verdictOrder[a.verdict] - verdictOrder[b.verdict];
    if (byVerdict) return byVerdict;

    // Programs with tested rules before ones we know little about.
    const untested = (m) => (m.rulesOnFile && m.verified ? 0 : 1);
    const byTested = untested(a) - untested(b);
    if (byTested) return byTested;

    // A program you can actually get a form for beats one you can't.
    const aForm = a.program.forms?.some((f) => f.has_real_form) ? 0 : 1;
    const bForm = b.program.forms?.some((f) => f.has_real_form) ? 0 : 1;
    if (aForm !== bForm) return aForm - bForm;

    const byChecks = a.checks.length - b.checks.length;
    if (byChecks) return byChecks;

    // Bigger help first among equals; no dollar figure on file sorts after
    // any figure, since it can't be compared.
    const byBenefit = (b.benefit ?? -1) - (a.benefit ?? -1);
    if (byBenefit) return byBenefit;

    return confidenceRank(a.program) - confidenceRank(b.program);
  });

  // Bundles: a program that comes with another one in these results moves
  // to sit right after it, so one application reads as one step.
  const links = bundles(results.map((r) => r.program));
  const byId = new Map(results.map((r) => [r.program.program_id, r]));
  for (const [childId, link] of links) {
    const child = byId.get(childId);
    const parent = byId.get(link.parentId);
    if (!child || !parent) continue;
    child.bundledWith = link;
    (parent.bundles ||= []).push({ program_id: childId, program_name: child.program.program_name, how: link.how });
  }
  const ordered = [];
  for (const r of results) {
    if (r.bundledWith) continue;
    ordered.push(r);
    for (const c of r.bundles || []) ordered.push(byId.get(c.program_id));
  }

  nearMisses.sort((a, b) => a.ratio - b.ratio);
  return {
    results: ordered,
    nearMisses: nearMisses.slice(0, 5),
    questions: rankQuestions(programs, answers, lookup, proportional, ordered),
  };
}

// ---------------------------------------------------------------------------
// Fewest questions: what each yes/no question would actually change
// ---------------------------------------------------------------------------

/** The circumstance questions, in the screener's order. */
export const CIRCUMSTANCE_KEYS = CIRCUMSTANCE_RULES.map((r) => r.key);

/**
 * For each circumstance not yet confirmed, re-screens every program as if the
 * answer were yes and counts what that answer would change for THIS person in
 * THIS market: programs it would SETTLE (possible -> likely), programs it
 * would BOOST (a program built for that group, which then ranks higher), and
 * every program it TOUCHES at all. A question with no effect anywhere in the
 * person's area and needs is not worth their time: touches is 0.
 *
 * Counterfactual rather than counted from the notes, so qualifying any-of
 * groups, implied answers (a utility visit implies the account) and the
 * unhoused-implies-crisis rule are all honoured exactly as the matcher reads
 * them. Unconfirmed stays "unknown", never "no", per the house rule.
 *
 * @returns {{key: string, settles: number, boosts: number, touches: number, score: number}[]}
 *   best first; keys already confirmed are left out.
 */
export function questionImpact(programs, answers, lookup, proportional, { keys = CIRCUMSTANCE_KEYS } = {}) {
  const base = new Map();
  for (const program of programs) {
    base.set(program.program_id, evaluateProgram(program, answers, lookup, proportional));
  }
  const out = [];
  for (const key of keys) {
    if (answers.circumstances?.[key]) continue;
    const yes = { ...answers, circumstances: { ...(answers.circumstances || {}), [key]: true } };
    let settles = 0;
    let boosts = 0;
    let touches = 0;
    for (const program of programs) {
      const before = base.get(program.program_id);
      if (before.verdict === 'excluded') continue;
      const after = evaluateProgram(program, yes, lookup, proportional);
      const settled = before.verdict === 'possible' && after.verdict === 'likely';
      const boosted = (after.fit?.length || 0) > (before.fit?.length || 0);
      const changed = settled || boosted || after.verdict !== before.verdict ||
        (after.checks?.length || 0) !== (before.checks?.length || 0);
      if (settled) settles += 1;
      if (boosted) boosts += 1;
      if (changed) touches += 1;
    }
    out.push({ key, settles, boosts, touches, score: settles * 3 + boosts * 2 + touches });
  }
  return out.sort((a, b) => b.score - a.score || keys.indexOf(a.key) - keys.indexOf(b.key));
}

/**
 * The follow-up questions worth asking, best first, in the shape
 * insights.bestQuestions returns. Income leads when it is missing (it decides
 * more programs than any yes/no question); then the circumstance questions by
 * what they would change. Questions that change nothing are dropped.
 */
export function rankQuestions(programs, answers, lookup, proportional, results, limit = 5) {
  const out = [];
  if (answers.income == null) {
    const income = bestQuestions(results, 10).find((q) => q.key === 'income');
    if (income) out.push(income);
  }
  for (const q of questionImpact(programs, answers, lookup, proportional)) {
    if (!q.touches || !QUESTIONS[q.key]) continue;
    out.push({ key: q.key, ...QUESTIONS[q.key], settles: q.settles, touches: q.touches, boosts: q.boosts });
  }
  return out.slice(0, limit);
}

// ---------------------------------------------------------------------------
// "When you move in": utility help for someone finding a rental
// ---------------------------------------------------------------------------

/**
 * Someone looking for a rental didn't ask about utility bills, but once they
 * move in they will have one. This screens the utility programs as if they had
 * asked (renting, account in their name), and returns the ones not already in
 * their results. Shutoff/crisis-only programs are left out unless the person
 * said they are in a crisis: a new tenant has no shutoff to stop.
 * Returns [] when the person already asked for utility help (or "staying",
 * which includes it), so nothing is listed twice.
 */
// Help for bills already overdue: nothing a new tenant needs yet.
const BEHIND_ON_BILLS = /shut-?off|disconnect|delinquen|arrear|payment arrangement|past[- ]due|crisis/i;

export function moveInPrograms(programs, answers, lookup, proportional, mainResults = [], options = {}) {
  const help = answers.help || [];
  if (!help.includes('rental') || help.includes('utility') || help.includes('staying')) return [];
  const shown = new Set(mainResults.map((r) => r.program.program_id));
  const inCrisis = Boolean(answers.circumstances?.crisis || answers.circumstances?.unhoused);
  return screenAll(programs, tenantAnswers(answers), lookup, proportional, options).results.filter((r) =>
    !shown.has(r.program.program_id) &&
    HELP_PATTERNS.utility.test(r.program.category || '') &&
    (inCrisis || (!(r.open || []).includes('crisis') && !BEHIND_ON_BILLS.test(r.program.program_name || ''))));
}

/** The same person, asked as a new tenant who needs help with a utility bill. */
export function tenantAnswers(answers) {
  return {
    ...answers,
    help: ['utility'],
    situation: 'renting',
    circumstances: { ...(answers.circumstances || {}), utilityAccount: true },
  };
}
