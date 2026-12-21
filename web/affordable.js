// Income-restricted apartments: which ones a person can apply to.
//
// No DOM here, so it is testable alone. The properties come from the
// affordable_properties table (Oregon and Minnesota Affordable Rental Housing
// Databases). Each serves households up to an AMI tier, tested against HUD's
// limits for the person's county like any HUD-MFI program.
//
// They show only to people who would income-qualify (zack, 2026-12-19), but
// the house rules still hold: missing income, or a property with no known
// tier, keeps the property with a note, and income excludes only above 110%
// of the limit.

export const WAITLIST_NOTE =
  'Affordable apartments and Section 8 vouchers fill from waitlists that often take 2 to 3 years. ' +
  'Apply to several, and keep your phone number and address current with each one so you do not lose your place.';

const OVER_LIMIT_MARGIN = 1.1;
const WAITLIST_ORDER = { open: 0, 'opening announced': 1, 'no waitlist': 1, unknown: 2, closed: 3 };

/**
 * @param {object[]} properties rows from affordable_properties
 * @param {object} answers the wizard's answers (state, counties, householdSize, income, circumstances)
 * @param {(standardId: string, tierPct: number, size: number) => number|null} lookup
 * @param {string[]} [counties] the search area (defaults to answers.counties)
 * @returns {{property: object, verdict: 'likely'|'possible', limit: number|null, notes: string[]}[]}
 */
export function screenAffordable(properties, answers, lookup, counties = answers.counties || []) {
  const wanted = new Set(counties.map((c) => String(c).toLowerCase()));
  const senior = Boolean(answers.circumstances?.senior);
  const out = [];
  for (const property of properties || []) {
    if (answers.state && property.state_code !== answers.state) continue;
    if (wanted.size && !wanted.has(String(property.county).toLowerCase())) continue;

    const notes = [];
    const tier = property.income_tier_pct != null ? Number(property.income_tier_pct) : null;
    const limit = tier ? lookup('HUD-MFI', tier, answers.householdSize || 1) : null;
    let verdict = 'likely';
    if (limit == null) {
      verdict = 'possible';
      notes.push('Income limit not published — ask the property.');
    } else if (answers.income == null) {
      verdict = 'possible';
      notes.push(`Income must be under about $${Math.round(limit).toLocaleString('en-US')} for your household.`);
    } else if (answers.income > limit * OVER_LIMIT_MARGIN) {
      continue;
    } else if (answers.income > limit) {
      verdict = 'possible';
      notes.push('Your income is just over the limit — ask how they count it.');
    }
    if (property.senior_only) {
      notes.push('For seniors (usually 62 and older).');
      if (!senior) verdict = 'possible';
    }
    out.push({ property, verdict, limit, notes });
  }

  const rank = (m) => [
    WAITLIST_ORDER[m.property.waitlist_status] ?? 2,
    senior && m.property.senior_only ? 0 : 1,
    m.verdict === 'likely' ? 0 : 1,
    -(Number(m.property.total_units) || 0),
  ];
  return out.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
    return 0;
  });
}

/** Plain words for a property's waitlist status. */
export function waitlistLabel(status) {
  switch (status) {
    case 'open': return 'Waitlist open';
    case 'closed': return 'Waitlist closed';
    case 'opening announced': return 'Waitlist opening soon';
    case 'no waitlist': return 'No waitlist';
    default: return 'Waitlist: call to ask';
  }
}

/** Whether a program is a voucher or subsidized-housing waitlist. */
export function isWaitlistProgram(program) {
  const text = `${program?.program_name || ''} ${program?.category || ''}`;
  return /housing choice voucher|section 8|public housing|project[- ]based|\bvoucher\b|subsidi[sz]ed (?:rental|housing)/i.test(text);
}

// States whose affordable-building (waitlist) data is loaded. Range has no
// Orange County database yet (pilot readiness CA-2), so a California
// household sees "coming soon", never "none in your area".
export const WAITLIST_DATA_STATES = ['OR', 'MN'];

/**
 * Which empty or error state the waitlist list is in, or null when there are
 * rows to show. Kept apart from the DOM so each case can be tested:
 *   loading | error | coverage (no data for this region yet) |
 *   none (covered, nothing on file here) | filtered (filters hide them all)
 */
export function waitlistState({ state, properties, matched, visible }) {
  if (properties === undefined) return 'loading';
  if (!WAITLIST_DATA_STATES.includes(String(state || '').toUpperCase())) return 'coverage';
  if (properties === null) return 'error';
  if (!matched) return 'none';
  if (!visible) return 'filtered';
  return null;
}

export const WAITLIST_COMING_SOON = 'Affordable-building waitlist data for Orange County is coming soon — try Programs or Rentals.';
