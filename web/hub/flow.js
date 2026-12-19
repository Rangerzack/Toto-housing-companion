// The Toto hub's profile setup, with no DOM: which question comes next, what
// each one offers, and how an answer reads back. hub.js draws it.
//
// These are the screener's questions (same `answers` shape, same matcher), so
// the hub never becomes a second screening path - only a different way of
// asking. Steps a saved profile already answers are never asked again.

export const CIRCUMSTANCES = [
  ['crisis', 'Facing eviction, a utility shutoff, or having to leave'],
  ['unhoused', 'No stable place to stay right now'],
  ['children', 'Children at home, or someone is pregnant'],
  ['veteran', 'Someone served in the military'],
  ['disability', 'Someone has a disability'],
  ['senior', 'Someone is 60 or older'],
  ['utilityAccount', 'A utility account is in your name'],
  ['firstTimeBuyer', "No one has owned a home in the last 3 years"],
];
// Someone in an emergency must always be able to say so (CLAUDE.md).
export const ALWAYS_ASKED = ['crisis', 'unhoused'];

const HELP = [
  ['rental', 'Finding a place to rent'],
  ['staying', 'Staying in my home'],
  ['utility', 'Paying utility bills'],
  ['buying', 'Buying a home'],
];
const BEDROOMS = [['any', 'Any size'], ['0', 'Studio'], ['1', '1 bedroom'], ['2', '2 bedrooms'], ['3', '3 bedrooms'], ['4', '4 or more']];

const money = (n) => `$${new Intl.NumberFormat('en-US').format(Math.round(n))}`;
const list = (items) => items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

export function blankAnswers() {
  return {
    state: null, counties: [], areaIds: [], county: null, areaId: null, statewideAreaId: null,
    help: [], situation: null, bedrooms: null, bathrooms: null, maxRent: null,
    householdSize: 1, income: null, incomePeriod: 'year', circumstances: {},
  };
}

/**
 * Each step: `asked(answers)` - whether it applies; `label(answers)` - how the
 * person's answer reads back in the conversation; `field` - the line it fills
 * on the profile pass.
 */
export const STEPS = [
  {
    id: 'state', field: 'State', kind: 'single',
    prompt: () => 'First, where do you live? A city or county is fine.',
    example: 'For example: Medford, or Stearns County',
    options: (_, { states }) => states.map((s) => [s.code, s.label]),
    asked: () => true,
    label: (a, { states }) => states.find((s) => s.code === a.state)?.label || null,
  },
  {
    id: 'county', field: 'Area', kind: 'multi',
    prompt: (a, ctx) => `Which city or county in ${ctx?.states?.find((s) => s.code === a.state)?.label || 'your state'}? You can name more than one if you'd move nearby.`,
    example: 'For example: Jackson and Josephine',
    options: (a, { states }) => (states.find((s) => s.code === a.state)?.counties || []).map((c) => [c.name, `${c.name} County`]),
    asked: () => true,
    label: (a) => (a.counties.length ? `${list(a.counties)} ${a.counties.length > 1 ? 'counties' : 'County'}` : null),
  },
  {
    id: 'help', field: 'Looking for', kind: 'multi',
    prompt: () => "What's going on? Tell me what you need help with.",
    example: 'For example: behind on rent, or need help with my electric bill',
    options: () => HELP,
    asked: () => true,
    label: (a) => (a.help.length ? list(HELP.filter(([v]) => a.help.includes(v)).map(([, t]) => t.toLowerCase())).replace(/^./, (c) => c.toUpperCase()) : null),
  },
  {
    id: 'situation', field: 'Home', kind: 'single',
    prompt: () => 'Do you rent your home, or own it?',
    example: 'For example: we rent',
    hint: 'Programs for renters and owners are different.',
    options: () => [['renting', 'I rent'], ['homeowner', 'I own']],
    asked: (a) => a.help.includes('staying'),
    label: (a) => ({ renting: 'I rent', homeowner: 'I own' })[a.situation] || null,
  },
  {
    id: 'bedrooms', field: 'Rent up to', kind: 'rent',
    prompt: () => 'What could you pay for rent each month, and how many bedrooms do you need?',
    example: 'For example: up to $1,200, 2 bedrooms',
    hint: 'Leave the rent blank if you are not sure.',
    options: () => BEDROOMS,
    asked: (a) => a.help.includes('rental'),
    label: (a) => {
      const beds = BEDROOMS.find(([v]) => v === a.bedrooms)?.[1];
      const rent = a.maxRent ? `Up to ${money(a.maxRent)} a month` : 'No rent limit';
      return a.bedrooms == null && a.maxRent == null ? null : [rent, beds?.toLowerCase()].filter(Boolean).join(', ');
    },
  },
  {
    id: 'household', field: 'Household', kind: 'household',
    prompt: () => 'Who lives with you?',
    example: 'For example: me and my two kids',
    hint: 'Income limits depend on household size.',
    options: () => [['1', 'Just me'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6 or more']],
    asked: () => true,
    label: (a) => (a.householdSize === 1 ? 'Just me' : `${a.householdSize} people`),
  },
  {
    id: 'income', field: 'Income', kind: 'income',
    prompt: () => 'About how much does your household make, before taxes?',
    hint: 'A rough number is fine, monthly or yearly. Count everyone who lives with you, or say "not sure".',
    example: 'For example: about $2,500 a month',
    asked: () => true,
    label: (a) => (a.income == null ? 'Not sure' : `${money(a.income)} a year`),
  },
  {
    id: 'circumstances', field: 'Situation', kind: 'multi',
    prompt: (a, ctx) => {
      const items = circumstanceOptions(a, ctx?.impact, ctx?.skip).map(([, label]) => label.toLowerCase());
      return `Last one, and it's optional. Does anything like this apply: ${items.slice(0, -1).join('; ')}${items.length > 1 ? '; or ' : ''}${items.at(-1)}?`;
    },
    hint: 'Some programs are built for these, and leaving them out never counts against you. Say "none" if nothing fits.',
    example: 'For example: none, or my husband is a veteran',
    options: (a, ctx) => circumstanceOptions(a, ctx.impact, ctx.skip),
    asked: () => true,
    label: (a) => {
      const n = Object.values(a.circumstances).filter(Boolean).length;
      return n ? `${n} noted` : 'None of these';
    },
  },
];

/**
 * Circumstance boxes worth asking for THIS person (matcher.questionImpact):
 * crisis and unhoused always, first; the rest only if they change something,
 * most useful first. Without impact data every box shows.
 */
export function circumstanceOptions(answers, impact, skip = null) {
  // Never ask what is already known: from the profile, or said earlier in
  // the conversation ("me and my 2 kids" already says children).
  const show = CIRCUMSTANCES.filter(([k]) => (k !== 'firstTimeBuyer' || answers.help.includes('buying')) && !skip?.has(k));
  if (!impact) return show;
  const rank = new Map(impact.map((q, i) => [q.key, { i, touches: q.touches }]));
  return show
    .filter(([k]) => ALWAYS_ASKED.includes(k) || answers.circumstances[k] || (rank.get(k)?.touches ?? 1) > 0)
    .sort(([a], [b]) => {
      const ia = ALWAYS_ASKED.indexOf(a), ib = ALWAYS_ASKED.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return (rank.get(a)?.i ?? 99) - (rank.get(b)?.i ?? 99);
    });
}

/** The steps that apply to these answers, in order. */
export function stepsFor(answers) {
  return STEPS.filter((s) => s.asked(answers));
}

/** The next question to ask, or null when the profile is complete. */
export function nextStep(answers, done) {
  return stepsFor(answers).find((s) => !done.has(s.id)) || null;
}

/** [answered, total] for the progress meter. */
export function progress(answers, done) {
  const steps = stepsFor(answers);
  return [steps.filter((s) => done.has(s.id)).length, steps.length];
}

/**
 * Applies one answer. Changing the state clears the counties (they are
 * state-specific); dropping a need drops the questions only it asked.
 */
export function applyAnswer(answers, stepId, value, { states }) {
  const a = answers;
  switch (stepId) {
    case 'state': {
      const s = states.find((x) => x.code === value);
      if (a.state !== value) Object.assign(a, { counties: [], areaIds: [], county: null, areaId: null });
      a.state = value;
      a.statewideAreaId = s?.statewideAreaId || null;
      break;
    }
    case 'county': {
      const s = states.find((x) => x.code === a.state);
      const chosen = (s?.counties || []).filter((c) => value.includes(c.name));
      a.counties = chosen.map((c) => c.name);
      a.areaIds = chosen.map((c) => c.areaId);
      a.county = a.counties[0] || null;
      a.areaId = a.areaIds[0] || null;
      break;
    }
    case 'help':
      a.help = value;
      if (!value.includes('staying')) a.situation = null;
      if (!value.includes('rental')) { a.bedrooms = null; a.maxRent = null; }
      break;
    case 'situation': a.situation = value; break;
    case 'bedrooms': a.bedrooms = value.bedrooms ?? null; a.maxRent = value.maxRent ?? null; break;
    case 'household': a.householdSize = Math.min(12, Math.max(1, Number(value) || 1)); break;
    case 'income': a.income = value == null ? null : Math.round(Number(value)); break;
    case 'circumstances':
      a.circumstances = Object.fromEntries(value.map((k) => [k, true]));
      break;
  }
  return a;
}

/**
 * Circumstance -> the profile field that stores it. Children and age are
 * read from children_count / is_pregnant / age_range, which the hub does not
 * write; the rest are saved yes AND no so they are never asked twice.
 */
export const CIRCUMSTANCE_FIELDS = {
  veteran: 'is_veteran',
  disability: 'has_disability',
  crisis: 'in_crisis',
  firstTimeBuyer: 'is_first_time_buyer',
  utilityAccount: 'has_utility_account',
};

/** Circumstances a profile row has an answer for (true or false, not blank). */
export function knownCircumstances(profile) {
  const row = profile || {};
  const known = new Set();
  for (const [key, field] of Object.entries(CIRCUMSTANCE_FIELDS)) {
    if (row[field] != null) known.add(key);
  }
  if (row.at_risk_of_homelessness != null) known.add('crisis');
  if (row.age_range) known.add('senior');
  if (row.children_count != null || row.is_pregnant != null) known.add('children');
  if (row.housing_status) known.add('unhoused');
  return known;
}

/**
 * What else a profile already says about the setup questions, beyond the
 * fields stepsSatisfiedBy() reads (zack, 2026-12-19: Toto must not ask what
 * it could know). Only certain readings: adults + children counts give the
 * household; a rent, a landlord or a voucher says renting; SSDI or a
 * "disabled" work status says disability; VA benefits say veteran; WIC or a
 * parent household says children. Returns { household?, situation?, yes: [] }.
 */
export function inferFromProfile(profile) {
  const row = profile || {};
  const out = { yes: [] };
  const fa = row.form_answers || {};
  const benefits = new Set([...(row.benefits || []), ...(row.income_sources || [])]);
  if (row.household_size == null) {
    if (row.adults_count != null && row.children_count != null && row.adults_count + row.children_count > 0) out.household = row.adults_count + row.children_count;
    else if (row.household_composition === 'single') out.household = 1;
  }
  if (!row.housing_status && (Number(row.current_rent) > 0 || fa.landlord_name || benefits.has('section-8') || benefits.has('public-housing'))) out.situation = 'renting';
  if (row.has_disability == null && (benefits.has('ssdi') || benefits.has('ssi-ssdi') || row.employment_status === 'disabled')) out.yes.push('disability');
  if (row.is_veteran == null && (benefits.has('veterans-benefits') || benefits.has('va-benefits'))) out.yes.push('veteran');
  if (row.children_count == null && row.is_pregnant == null && (benefits.has('wic') || ['single-parent', 'two-parent'].includes(row.household_composition))) out.yes.push('children');
  return out;
}

/** Turns a typed amount ("2,900", "$32k") into whole dollars, or null. */
export function parseMoney(text) {
  const t = String(text || '').trim().toLowerCase().replace(/[$,\s]/g, '');
  if (!t) return null;
  const m = /^(\d+(?:\.\d+)?)(k)?$/.exec(t);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] ? 1000 : 1);
  return n > 0 ? Math.round(n) : null;
}
