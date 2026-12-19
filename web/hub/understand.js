// Reads a typed answer during profile setup, on the device, with no AI.
//
// zack (2026-12-19): "all questions should be a conversation flow not
// multiple choice". People type the way they talk ("Medford", "me and my two
// kids", "about 2,500 a month"); this turns that into the same `answers` the
// screener uses. When it can't tell, it says what it needs instead of
// guessing: a wrong guess here would quietly change someone's matches.
//
// understand(stepId, text, ctx) -> { ok: true, value, say?, alsoDone? }
//                                | { ok: false, say }

const NUMBER_WORDS = {
  zero: 0, none: 0, one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const STATE_WORDS = {
  OR: /\b(oregon|ore\.?|or)\b/i,
  MN: /\b(minnesota|minn\.?|mn)\b/i,
  CA: /\b(california|calif\.?|ca)\b/i,
};

const norm = (t) => String(t || '').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
const has = (t, re) => re.test(t);

export const SKIP = /\b(not sure|don'?t know|dunno|no idea|skip|rather not|prefer not|pass)\b/i;
export const NO = /^(no|nope|nah|none|none of (these|them|those|that)|nothing|n\/a|not really|no thanks?)\b[.! ]*$/i;
export const YES = /^(yes|yeah|yep|yup|sure|correct|right|that'?s right|it does|i am|we are|true)\b/i;

/** Dollar amounts in a sentence: "$1,200", "1200", "1.2k", "2 thousand". */
export function readMoney(text) {
  const t = norm(text).replace(/,(?=\d{3}\b)/g, '');
  const m = /\$?\s*(\d+(?:\.\d+)?)\s*(k|thousand)?\b/.exec(t);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] ? 1000 : 1);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** How often an amount is: 'month' | 'year' | 'week' | 'hour' | null. */
export function readPeriod(text) {
  const t = norm(text);
  if (/\b(a|per|each|every|\/)\s?(month|mo)\b|\bmonthly\b|\/mo\b|\bmonth\b/.test(t)) return 'month';
  if (/\b(a|per|each|every|\/)\s?(year|yr)\b|\byearly\b|\bannual(ly)?\b|\byear\b/.test(t)) return 'year';
  if (/\b(a|per|each|every)\s?week\b|\bweekly\b/.test(t)) return 'week';
  if (/\b(an|per|each|every|\/)\s?(hour|hr)\b|\bhourly\b/.test(t)) return 'hour';
  return null;
}

function firstNumber(t) {
  const d = /\b(\d{1,2})\b/.exec(t);
  if (d) return Number(d[1]);
  for (const word of t.split(/[^a-z]+/)) if (word in NUMBER_WORDS && word !== 'a' && word !== 'an') return NUMBER_WORDS[word];
  return null;
}

/** "just me" 1, "me and my wife" 2, "me and my two kids" 3, "4 of us" 4. */
export function readHousehold(text) {
  const t = norm(text);
  if (/^\d{1,2}$/.test(t)) return Number(t);
  if (/\b(just|only) (me|myself)\b|\b(by )?myself\b|\balone\b|^me$|^i live alone/.test(t)) return 1;
  const total = /\b(\d{1,2}|[a-z]+) (of us|people|persons|in (my|our|the) (house|home|household))\b/.exec(t);
  if (total) {
    const n = /^\d+$/.test(total[1]) ? Number(total[1]) : NUMBER_WORDS[total[1]];
    if (n) return n;
  }
  if (/\b(me|i|myself)\b/.test(t) && /\band\b|\bplus\b|\bwith\b/.test(t)) {
    // Me + each group named after it: "me, my wife and our 3 kids" = 1 + 1 + 3.
    let count = 1;
    const parts = t.replace(/^.*?\b(me|i|myself)\b/, '').split(/,|\band\b|\bplus\b|\bwith\b/).map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
      const n = firstNumber(part);
      count += n != null && n > 0 ? n : 1;
    }
    return count;
  }
  const n = firstNumber(t);
  return n && n > 0 ? n : null;
}

/** The counties (and state) a sentence names, by county or by city. */
export function readPlace(text, { states, cityCounties }, knownState = null) {
  const t = norm(text);
  let state = null;
  for (const s of states) if (STATE_WORDS[s.code]?.test(t) || norm(s.label) === t) state = state ? 'ambiguous' : s.code;
  if (state === 'ambiguous') state = null;
  // "OR" and "CA" are also English words; only trust them as the whole answer
  // or beside a place name, which the county/city match below provides.
  if (state && /^(or|ca)$/i.test((STATE_WORDS[state].exec(t) || [''])[0]) && !/[A-Z]{2}/.test(String(text))) {
    if (!/,\s*(or|ca)\b/i.test(String(text))) state = null;
  }
  const want = state || knownState;
  const found = new Map(); // state -> Set(county)
  const add = (code, county) => {
    if (!found.has(code)) found.set(code, new Set());
    found.get(code).add(county);
  };
  for (const s of states) {
    if (want && s.code !== want) continue;
    for (const c of s.counties) {
      const name = norm(c.name);
      if (new RegExp(`\\b${name.replace(/ /g, '\\s+')}\\b(\\s+county)?`, 'i').test(t) && (s.counties.length > 1 || /\bcounty\b|orange/.test(t))) add(s.code, c.name);
    }
    for (const [city, counties] of Object.entries(cityCounties?.[s.code] || {})) {
      if (new RegExp(`\\b${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(t)) counties.forEach((c) => add(s.code, c));
    }
  }
  if (found.size === 1) {
    const [[code, set]] = [...found];
    return { state: code, counties: [...set] };
  }
  if (found.size > 1) return { state: null, counties: [], ambiguous: [...found.keys()] };
  return { state, counties: [] };
}

const HELP_WORDS = [
  ['rental', /\b(rent(al)?s?|apartment|apt|place to (live|stay|rent)|find(ing)? (a )?(place|home|house|housing)|move|moving|new place|housing)\b/i],
  ['staying', /\b(behind on (rent|mortgage)|evict|eviction|keep (my|our) (home|house|place)|stay(ing)? in (my|our)|mortgage|repairs?|fix (my|our)|foreclos)/i],
  ['utility', /\b(utilit(y|ies)|electric(ity)?|power|heat(ing)?|gas|water|energy|bills?|shut ?off|disconnect)/i],
  ['buying', /\b(buy(ing)?|purchase|own (a|my own) home|first[- ]time (home ?)?buyer|down payment|homeownership)\b/i],
];

export function readHelp(text) {
  const t = norm(text);
  const out = [];
  for (const [key, re] of HELP_WORDS) if (re.test(t)) out.push(key);
  // "behind on rent" is staying, not finding a rental.
  if (out.includes('staying') && out.includes('rental') && !/\b(find|new|move|apartment|place to)\b/.test(t)) out.splice(out.indexOf('rental'), 1);
  // "mortgage help" is staying; "buy" with mortgage is buying.
  if (out.includes('buying') && out.includes('staying') && /\bmortgage\b/.test(t) && !/\b(behind|keep|foreclos|repair)/.test(t)) out.splice(out.indexOf('staying'), 1);
  return out;
}

const CIRC_WORDS = [
  ['crisis', /\b(evict|eviction|shut ?off|disconnect|losing (my|our) (home|house|place|housing)|kicked out|notice to (vacate|quit)|have to leave|being displaced|displace|behind on rent|past due)/i],
  ['unhoused', /\b(homeless|no (stable )?(place|home|housing)|shelter|living in (my|our|a) (car|van|truck|rv)|sleeping (outside|in)|couch ?surf|staying with (friends|family|others)|on the street)/i],
  ['children', /\b(kids?|child(ren)?|son|daughter|baby|pregnant|expecting|minor)\b/i],
  ['veteran', /\b(veteran|vet|military|served|army|navy|marines?|air force|coast guard|national guard)\b/i],
  ['disability', /\b(disab(led|ility)|ssi|ssdi|wheelchair|handicap)/i],
  ['senior', /\b(senior|elderly|retired|grandparent)\b|\b(over|older than) (60|sixty|62|65)\b|\b(6\d|7\d|8\d|9\d)\b|\b60\+/i],
  ['utilityAccount', /\b(account|bill)s? (is |are )?in my name\b|\bmy name (is )?on the (bill|account)/i],
  ['firstTimeBuyer', /\bfirst[- ]time\b|\bnever owned\b/i],
];

export function readCircumstances(text) {
  const t = norm(text);
  const out = [];
  for (const [key, re] of CIRC_WORDS) if (re.test(t)) out.push(key);
  return out;
}

const BEDROOM_WORDS = /\b(studio|(\d|one|two|three|four|five)\s*-?\s*(bed(room)?s?|br|bd)\b)/i;
export function readBedrooms(text) {
  const t = norm(text);
  const m = BEDROOM_WORDS.exec(t);
  if (!m) return /\bany (size|number)\b|\bdoesn'?t matter\b/.test(t) ? 'any' : null;
  if (/studio/.test(m[1])) return '0';
  const n = /^\d$/.test(m[2]) ? Number(m[2]) : NUMBER_WORDS[m[2]];
  return n == null ? null : String(Math.min(4, n));
}

const money = (n) => `$${new Intl.NumberFormat('en-US').format(Math.round(n))}`;

/** The main entry: what this typed text answers for this step. */
/**
 * The place a profile already names without a county: the home or mailing
 * city saved from a form. Returns { state, counties, city } or null, and
 * never guesses between states.
 */
export function placeFromProfile(profile, ctx) {
  const fa = profile?.form_answers || {};
  for (const key of ['home_city', 'mailing_city']) {
    const city = String(fa[key] || '').trim();
    if (!city) continue;
    const place = readPlace(city, ctx, profile.state || null);
    if (place.counties.length && !place.ambiguous) return { ...place, city };
  }
  return null;
}

export function understand(stepId, text, ctx) {
  const t = norm(text);
  if (!t) return { ok: false, say: 'Type your answer in the box below.' };
  switch (stepId) {
    case 'state':
    case 'county': {
      let place = readPlace(text, ctx, stepId === 'county' ? ctx.answers?.state : null);
      // A town outside the state on file ("Medford" when the profile says
      // Minnesota) is still a place Toto knows: take it, state and all.
      if (stepId === 'county' && !place.counties.length && !place.ambiguous) place = readPlace(text, ctx, null);
      if (place.ambiguous) {
        return { ok: false, ambiguous: true, say: `That name is in more than one state I cover. Which state: ${place.ambiguous.map((c) => ctx.states.find((s) => s.code === c)?.label).join(' or ')}?` };
      }
      if (place.counties.length) return { ok: true, value: place, alsoDone: ['state', 'county'] };
      if (place.state && stepId === 'state') {
        const s = ctx.states.find((x) => x.code === place.state);
        if (s.counties.length === 1) return { ok: true, value: { state: s.code, counties: [s.counties[0].name] }, alsoDone: ['state', 'county'] };
        return { ok: true, value: { state: s.code, counties: [] }, alsoDone: ['state'] };
      }
      const where = ctx.states.map((s) => s.name).join(', ');
      return { ok: false, say: `I didn't recognise that place. Toto covers ${where}. Try a city or county, like "Medford" or "Stearns County".` };
    }
    case 'help': {
      const help = readHelp(t);
      if (help.length) return { ok: true, value: help };
      return { ok: false, say: 'Tell me a little more. For example: "finding an apartment", "behind on rent", or "help with my electric bill".' };
    }
    case 'situation': {
      if (/\b(rent|renting|renter|lease|tenant|landlord)\b/.test(t)) return { ok: true, value: 'renting' };
      if (/\b(own|owner|homeowner|mortgage|my house|i bought)\b/.test(t)) return { ok: true, value: 'homeowner' };
      return { ok: false, say: 'Do you rent your home, or own it?' };
    }
    case 'bedrooms': {
      const bedrooms = readBedrooms(t);
      const noLimit = /\b(no limit|any ?thing|whatever|not sure|don'?t know)\b/.test(t);
      // A number that is the bedroom count is not the rent.
      const rentText = t.replace(BEDROOM_WORDS, ' ');
      let maxRent = readMoney(rentText);
      if (maxRent != null && maxRent < 100) maxRent = null;
      if (maxRent == null && bedrooms == null && !noLimit) {
        return { ok: false, say: 'How much could you pay each month, and how many bedrooms? For example: "up to $1,200, 2 bedrooms".' };
      }
      return { ok: true, value: { bedrooms: bedrooms || 'any', maxRent }, needsBedrooms: bedrooms == null && maxRent != null };
    }
    case 'household': {
      const n = readHousehold(t);
      if (n && n <= 20) return { ok: true, value: n };
      return { ok: false, say: 'How many people live with you, counting yourself? A number is fine.' };
    }
    case 'income': {
      if (SKIP.test(t)) return { ok: true, value: null };
      if (/\b(no income|nothing|zero|none|unemployed|no job)\b/.test(t) && readMoney(t) == null) return { ok: true, value: 0 };
      const amount = readMoney(t);
      if (amount == null) return { ok: false, say: 'About how much a year, or a month, before taxes? For example: "$2,500 a month". You can also say "not sure".' };
      const period = readPeriod(t) || (amount < 10000 ? 'month' : 'year');
      const yearly = period === 'month' ? amount * 12 : period === 'week' ? amount * 52 : period === 'hour' ? amount * 2080 : amount;
      const guessed = !readPeriod(t);
      return {
        ok: true,
        value: yearly,
        period,
        say: period === 'year' && !guessed ? null : `That's about ${money(yearly)} a year${guessed ? ` (I read ${money(amount)} as ${period === 'month' ? 'monthly' : 'yearly'})` : ''}.`,
      };
    }
    case 'circumstances': {
      if (NO.test(t) || SKIP.test(t)) return { ok: true, value: [] };
      const found = readCircumstances(t);
      if (found.length) return { ok: true, value: found };
      return { ok: false, say: 'Anything like a veteran at home, a disability, children, someone 60 or older, or an eviction or shutoff? Or say "none".' };
    }
    default:
      return { ok: false, say: '' };
  }
}
