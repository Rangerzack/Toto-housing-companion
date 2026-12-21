// ---------------------------------------------------------------------------
// Range Lab resources, mixed into the program catalogue
// ---------------------------------------------------------------------------
// Range's resource directory (range_resources, migration 0026, synced for
// Annum's markets only) holds listings, not researched programs: no income
// test, no structured rules. zack (2026-12-21) asked for them to sit among the
// programs, rated by how complete each one is rather than "verified or not":
// what it offers, who it is for, how to reach them, and when.
//
// So each resource becomes a program-shaped object the one matcher already
// understands: no structured rules (so never "likely", it lands in "Other
// resources that may help"), its county in program_counties, and a
// verification.confidence of High / Medium / Low with the gaps spelled out.
// No DOM here, so it is testable alone.

// The directory spans childcare, medical, food and more. Only what a housing
// screener should show comes in: these categories always ...
export const CORE_CATEGORIES = ['housing-assistance', 'houseless-crisis-shelter', 'utilities'];
// ... and these only when the listing itself is about housing or bills.
export const SIDE_CATEGORIES = [
  'financial-assistance', 'resource-navigation', 'legal-aid', 'veterans',
  'domestic-violence', 'seniors', 'disability',
];
export const SYNC_CATEGORIES = [...CORE_CATEGORIES, ...SIDE_CATEGORIES];

// Whole words, so "Rentals of track chairs" or "household sounds" don't count.
const HOUSING_WORDS = /\b(rent|rents|rental assistance|housing|shelters?|homeless(ness)?|houseless|evict\w*|utility|utilities|energy (bill|assistance)|heating|electric (bill|payment)|water bill|deposits?|mortgage|foreclos\w*|landlords?|tenants?)\b/i;

const CATEGORY_LABEL = {
  'housing-assistance': 'Housing assistance',
  'houseless-crisis-shelter': 'Emergency shelter',
  utilities: 'Utility assistance',
  'financial-assistance': 'Emergency financial assistance',
  'resource-navigation': 'Resource navigation',
  'legal-aid': 'Legal aid',
  veterans: 'Veteran services',
  'domestic-violence': 'Domestic violence services',
  seniors: 'Senior services',
  disability: 'Disability services',
};

const STATE_CODES = { oregon: 'OR', minnesota: 'MN', california: 'CA' };

const text = (v) => (v == null ? '' : String(v).trim());
const meaningful = (v, min = 12) => text(v).length >= min && !/^(n\/?a|none|unknown|not (listed|published|available))\.?$/i.test(text(v));

/** Whether a stored resource belongs in a housing screener at all. */
export function isRelevant(raw) {
  const category = text(raw?.category).toLowerCase();
  if (CORE_CATEGORIES.includes(category)) return true;
  if (!SIDE_CATEGORIES.includes(category)) return false;
  return HOUSING_WORDS.test([raw.name, raw.subcategory, raw.description, raw.eligibility_summary].map(text).join(' '));
}

/**
 * How complete a listing is, for someone deciding whether to call:
 * what they offer, who qualifies, how to reach them, when, and how fresh.
 * Returns {level: 'High'|'Medium'|'Low', known: [...], gaps: [...]}.
 */
export function confidenceOf(raw, today = new Date()) {
  const has = {
    offer: meaningful(raw.description, 20) || meaningful(raw.subcategory, 8),
    eligibility: meaningful(raw.eligibility_summary),
    reach: Boolean(tidyPhone(raw.contact_phone) || /^https?:\/\//i.test(text(raw.website)) || text(raw.contact_email)),
    where: meaningful(raw.physical_address, 8),
    when: meaningful(raw.hours_of_operation, 4) || Boolean(raw.structured_hours),
    how: Boolean(text(raw.availability_type)) || raw.accepts_walkins === true,
    documents: meaningful(raw.required_documents, 4),
  };
  const reviewed = Date.parse(text(raw.last_reviewed));
  const fresh = Number.isFinite(reviewed) && today.getTime() - reviewed < 365 * 86_400_000;

  const labels = {
    offer: 'what they offer',
    eligibility: 'who qualifies',
    reach: 'a phone, email or website',
    where: 'an address',
    when: 'hours',
    how: 'how to get in (walk-in, application, waitlist)',
    documents: 'documents to bring',
  };
  const known = Object.keys(labels).filter((k) => has[k]).map((k) => labels[k]);
  const gaps = Object.keys(labels).filter((k) => !has[k]).map((k) => labels[k]);
  if (!fresh) gaps.push(Number.isFinite(reviewed) ? 'a review in the last year' : 'a review date');

  let level = 'Low';
  if (has.offer && has.reach && has.eligibility && (has.when || has.where) && has.how && fresh) level = 'High';
  else if (has.offer && has.reach && (has.eligibility || has.how)) level = 'Medium';
  return { level, known, gaps };
}

function availability(raw) {
  switch (text(raw.availability_type).toLowerCase()) {
    case 'immediate':
    case 'same_day_intake':
    case 'ongoing':
      return 'Open';
    case 'waitlist':
      return 'Waitlist';
    case 'application':
      return 'Apply';
    default:
      return '';
  }
}

function howToEngage(raw) {
  const parts = [];
  const type = text(raw.availability_type).toLowerCase().replace(/_/g, ' ');
  if (type === 'immediate') parts.push('Help is available right away');
  else if (type === 'same day intake') parts.push('Same-day intake');
  else if (type === 'waitlist') parts.push('Waitlist');
  else if (type === 'application') parts.push('Apply with them');
  else if (type === 'ongoing') parts.push('Ongoing service');
  if (raw.accepts_walkins === true) parts.push('walk-ins welcome');
  if (tidyPhone(raw.contact_phone)) parts.push(`call ${tidyPhone(raw.contact_phone)}`);
  else if (/^https?:\/\//i.test(text(raw.website))) parts.push('see their website');
  return parts.length ? `${parts.join('; ')}.`.replace(/^./, (c) => c.toUpperCase()) : 'Contact them to ask how to apply.';
}

/** A stored resource as a program the matcher understands. */
export function resourceToProgram(row, today = new Date()) {
  const raw = row.raw || row;
  const state = STATE_CODES[text(raw.service_state).toLowerCase()] || text(row.state_code) || text(raw.service_state).toUpperCase();
  const county = text(row.county) || text(raw.service_county);
  const label = CATEGORY_LABEL[text(raw.category).toLowerCase()] || 'Community resource';
  const sub = serviceName(raw.subcategory);
  const conf = confidenceOf(raw, today);
  const website = /^https?:\/\//i.test(text(raw.website)) ? text(raw.website) : null;
  return {
    program_id: `RANGE-API-${raw.id}`,
    source: 'range',
    program_name: text(raw.name) || sub || label,
    category: sub && sub.toLowerCase() !== label.toLowerCase() ? `${label} — ${sub}` : label,
    administrator: text(raw.name),
    application_status: availability(raw),
    application_window: '',
    benefit_type: text(raw.description) || sub,
    max_benefit: '',
    benefit_frequency: '',
    application_method: howToEngage(raw),
    required_documents: text(raw.required_documents),
    priority_factors: '',
    other_disqualifiers: '',
    internal_notes: '',
    source_url: website,
    is_active: true,
    state_code: state,
    program_counties: county ? [{ county, state_code: state }] : [{ county: 'Unspecified', state_code: state }],
    // No structured rules: the matcher shows these as other resources, never
    // "likely". The summary is Range's own words about who it serves.
    eligibility: { summary: text(raw.eligibility_summary) },
    contacts: {
      phone: tidyPhone(raw.contact_phone),
      email: text(raw.contact_email),
      address: text(raw.physical_address),
      intake_hours: text(raw.hours_of_operation),
      service_area: county ? `${county} County` : '',
      website,
    },
    verification: {
      confidence: `${conf.level} (Range directory)`,
      confidence_level: conf.level,
      known: conf.known,
      data_gaps: conf.gaps.length ? `Not listed: ${conf.gaps.join(', ')}.` : '',
      last_verified: text(raw.last_reviewed) || null,
      primary_source: 'Range Lab resource directory',
    },
    forms: [],
    income_rule: null,
    apply_link: null,
  };
}

/** "+15416312235" -> "(541) 631-2235"; anything else is left as written. */
export function tidyPhone(s) {
  const m = /^\+?1?(\d{3})(\d{3})(\d{4})$/.exec(text(s).replace(/[\s().-]/g, ''));
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : text(s);
}

/** The service a listing names: "SITE | SERVICE" -> "Service". */
export function serviceName(s) {
  const parts = text(s).split('|').map((x) => x.trim()).filter(Boolean);
  return tidyCase(parts[parts.length - 1] || '');
}

/** "HOUSING CHOICE VOUCHER PROGRAM" -> "Housing Choice Voucher Program". */
export function tidyCase(s) {
  if (!s || /[a-z]/.test(s)) return s;
  return s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\b(And|Of|For|The|To|In|On|At|With)\b/g, (w, _x, i) => (i ? w.toLowerCase() : w));
}

/**
 * The agency itself out of a researched administrator cell:
 * "Housing Authority of Jackson County (HAJC), HUD-funded" ->
 * "Housing Authority of Jackson County".
 */
export function leadName(s) {
  return text(s).replace(/\([^)]*\)/g, ' ').split(/[,;]| with | in partnership | a department /i)[0].trim();
}

const norm = (s) => text(s).toLowerCase()
  .replace(/\bst\.?\s/g, 'saint ')
  .replace(/&/g, ' and ')
  .replace(/[^a-z0-9 ]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Resources as programs, minus the irrelevant and those already in the
 * researched catalogue (same name as a researched program or its
 * administrator in the same state): the researched row carries more.
 */
export function resourcesAsPrograms(rows, researched = [], today = new Date()) {
  const known = new Map();
  for (const p of researched) {
    for (const name of [p.program_name, p.administrator, leadName(p.administrator)]) {
      const key = norm(name);
      if (key.length >= 6) known.set(`${p.state_code}|${key}`, true);
    }
  }
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const raw = row.raw || row;
    if (!raw?.id || seen.has(raw.id) || !isRelevant(raw)) continue;
    seen.add(raw.id);
    const program = resourceToProgram(row, today);
    if (known.has(`${program.state_code}|${norm(raw.name)}`)) continue;
    out.push(program);
  }
  // One organisation often lists several services (shelter, navigation,
  // rent help): name each by its service so the rows can be told apart.
  const count = new Map();
  const orgKey = (p) => `${p.state_code}|${p.program_counties[0]?.county}|${norm(p.administrator)}`;
  for (const p of out) count.set(orgKey(p), (count.get(orgKey(p)) || 0) + 1);
  for (const p of out) {
    const raw = rows.find((r) => `RANGE-API-${(r.raw || r).id}` === p.program_id);
    const service = serviceName(raw ? (raw.raw || raw).subcategory : '');
    if (count.get(orgKey(p)) > 1 && service && norm(service) !== norm(p.administrator)) {
      p.program_name = norm(service).startsWith(norm(p.administrator))
        ? service
        : `${p.administrator}: ${service}`;
      p.category = p.category.split(' — ')[0];
    }
  }
  return out;
}
