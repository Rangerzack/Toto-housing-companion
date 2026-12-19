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
// "St Cloud", "St. Cloud" and "Saint Cloud" are one place.
const saint = (t) => t.replace(/\bst\.?\s+(?=[a-z])/g, 'saint ');

// Orange County is the only county Toto covers in California, so any of its
// cities places someone there (CITY_COUNTIES has no CA list, by design for
// listings, so the hub keeps its own).
const OC_CITIES = ['aliso viejo', 'anaheim', 'brea', 'buena park', 'costa mesa', 'cypress', 'dana point',
  'fountain valley', 'fullerton', 'garden grove', 'huntington beach', 'irvine', 'la habra', 'la palma',
  'laguna beach', 'laguna hills', 'laguna niguel', 'laguna woods', 'lake forest', 'los alamitos',
  'mission viejo', 'newport beach', 'orange', 'placentia', 'rancho santa margarita', 'san clemente',
  'san juan capistrano', 'santa ana', 'seal beach', 'stanton', 'tustin', 'villa park', 'westminster',
  'yorba linda', 'ladera ranch', 'rossmoor', 'midway city', 'trabuco canyon', 'coto de caza'];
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
  if (/\b(twice a month|semi-?monthly|two times a month)\b/.test(t)) return 'semimonth';
  if (/\b(every (two|2|other) weeks?|bi-?weekly|every 14 days)\b/.test(t)) return 'biweek';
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

const PERSON = /\b(wife|husband|partner|spouse|fianc[eé]e?|boyfriend|girlfriend|kids?|child(ren)?|sons?|daughters?|bab(y|ies)|boys|girls|twins|teens?|teenagers?|mom|mother|dad|father|parents?|brothers?|sisters?|siblings?|grand(ma|pa|mother|father|parents?|kids?|children|son|daughter)s?|aunt|uncle|cousins?|nieces?|nephews?|friends?|roommates?|adults?|persons?|people|others?|family)\b/;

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
  // "2 adults 1 kid", "two adults and three children": add the groups.
  const groups = [...t.matchAll(/\b(\d{1,2}|[a-z]+) (adults?|grown-?ups?|kids?|children|child|teens?|teenagers?|babies|baby|grandkids?|grandchildren)\b/g)]
    .map((m) => (/^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]]))
    .filter((n) => n != null && n > 0);
  const named = /\b(\d{1,2}|[a-z]+) adults?\b/.test(t);
  if (groups.length > 1 || (groups.length === 1 && named)) return groups.reduce((x, y) => x + y, 0);
  if (/\b(me|i|myself)\b/.test(t) && /\band\b|\bplus\b|\bwith\b|\+|&/.test(t)) {
    // Me + each person named after it: "me, my wife and our 3 kids" = 1 + 1 + 3.
    // Parts that name nobody ("she is a veteran", "we rent") add no one.
    let count = 1;
    const parts = t.replace(/^.*?\b(me|i|myself)\b/, '').split(/,|\band\b|\bplus\b|\bwith\b|\+|&/).map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
      if (!PERSON.test(part)) continue;
      if (/\btwins\b/.test(part)) { count += 2; continue; }
      const n = firstNumber(part);
      count += n != null && n > 0 ? n : 1;
    }
    return count;
  }
  const n = firstNumber(t);
  return n && n > 0 ? n : null;
}

/** The counties (and state) a sentence names, by county or by city. */
export function readPlace(text, { states, cityCounties }, knownState = null, { strict = false } = {}) {
  const t = saint(norm(text));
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
      // Mid-sentence ("I live on Lane Street") a bare county name is not a
      // place; it needs "county" after it.
      const re = new RegExp(`\\b${name.replace(/ /g, '\\s+')}\\b${strict ? '\\s+county' : '(\\s+county)?'}`, 'i');
      if (re.test(t) && (s.counties.length > 1 || /\bcounty\b/.test(t) || (!strict && /orange/.test(t)))) add(s.code, c.name);
    }
    const cities = Object.entries(cityCounties?.[s.code] || {});
    if (s.code === 'CA' && s.counties.length === 1) OC_CITIES.forEach((c) => cities.push([c, [s.counties[0].name]]));
    for (const [city, counties] of cities) {
      const key = saint(city);
      if (new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(t)) counties.forEach((c) => add(s.code, c));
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
  ['rental', /\b(rent(al)?s?|apartment|apt|place to (live|stay|rent)|find(ing)? (a )?(place|home|house|housing)|move|moving|new place|housing|need (a|somewhere|some ?place)( place)?( to (live|stay))?|somewhere to (live|stay)|homeless|shelter|deposit|section 8|voucher)\b/i],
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

const PER_YEAR = { year: 1, month: 12, semimonth: 24, biweek: 26, week: 52, hour: 2080 };
const PERIOD_WORDS = { month: 'monthly', year: 'yearly', semimonth: 'twice a month', biweek: 'every two weeks', week: 'weekly', hour: 'hourly' };
const money = (n) => `$${new Intl.NumberFormat('en-US').format(Math.round(n))}`;

/** The main entry: what this typed text answers for this step. */
/**
 * The place a profile already names without a county: the home or mailing
 * city saved from a form. Returns { state, counties, city } or null, and
 * never guesses between states.
 */
export function placeFromProfile(profile, ctx) {
  const fa = profile?.form_answers || {};
  for (const city0 of [fa.home_city, fa.mailing_city, ...(profile?.preferred_cities || [])]) {
    const city = String(city0 || '').trim();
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
      // A bare small number here is the bedroom count ("2").
      const bare = /^(\d|one|two|three|four|five|six)$/.exec(t);
      const bedrooms = bare ? String(Math.min(4, /^\d$/.test(bare[1]) ? Number(bare[1]) : NUMBER_WORDS[bare[1]])) : readBedrooms(t);
      const noLimit = /\b(no limit|any ?thing|whatever|not sure|don'?t know)\b/.test(t);
      // A number that is the bedroom count is not the rent.
      const rentText = bare ? '' : t.replace(BEDROOM_WORDS, ' ');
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
      const yearly = Math.round(amount * (PER_YEAR[period] || 1));
      const guessed = !readPeriod(t);
      return {
        ok: true,
        value: yearly,
        period,
        say: period === 'year' && !guessed ? null : `That's about ${money(yearly)} a year${guessed ? ` (I read ${money(amount)} as ${PERIOD_WORDS[period]})` : ''}.`,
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

/**
 * Everything else a sentence answers, beyond the question it was typed for.
 * "I'm behind on rent, it's me and my 2 kids in Medford" answers the needs
 * question AND where, who lives there, rent-or-own and children. Toto must
 * never ask what the person already said (zack, 2026-12-19), so each typed
 * answer is read against every question still open.
 *
 * Stricter than understand(): only phrasings that cannot mean anything else
 * are taken (a county name needs "county" after it, income needs a word like
 * "make" or "earn", rent needs "rent", "budget" or "afford"), because a wrong
 * guess here is silent. Returns { steps: {stepId: value}, circumstances: [] }.
 */
export function readEverything(text, ctx, currentStep) {
  const t = norm(text);
  const steps = {};
  if (!t) return { steps, circumstances: [] };

  if (currentStep !== 'state' && currentStep !== 'county') {
    const place = readPlace(text, ctx, null, { strict: true });
    if (place.counties.length && !place.ambiguous) steps.place = place;
  }

  if (currentStep !== 'help') {
    const help = [];
    if (/\b(behind on (my |the )?(rent|mortgage)|evict|notice to (vacate|quit)|foreclos|keep (my|our) (home|house|place))/.test(t)) help.push('staying');
    if (/\b(electric|power|heat(ing)?|gas|water|utilit(y|ies)) (bill|company|is (getting|being) (shut|cut)|shut ?off)|\bshut ?off notice\b|\bdisconnect(ion)? notice\b/.test(t)) help.push('utility');
    if (/\b(looking for|need|find(ing)?|want)\b[^.,]{0,30}\b(apartment|place to (live|rent|stay)|rental|house to rent)\b|\bhomeless\b|\bsomewhere to (live|stay)\b/.test(t)) help.push('rental');
    if (/\b(buy(ing)? (a |my first )?(home|house)|down payment|first[- ]time (home ?)?buyer)\b/.test(t)) help.push('buying');
    if (help.length) steps.help = help;
  }

  if (currentStep !== 'situation') {
    if (/\b(behind on (my |the )?rent|my (land ?lord|lease)|i rent\b|we rent\b|renting|tenant|section 8|voucher)/.test(t)) steps.situation = 'renting';
    else if (/\b(my|our) mortgage\b|\bi own (my|our|the) (home|house)\b|\bwe own\b|\bhomeowner\b/.test(t)) steps.situation = 'homeowner';
  }

  if (currentStep !== 'household') {
    const said = /\b(family of \d|family of [a-z]+|\d{1,2} of us|[a-z]+ of us|\d{1,2} people|just me\b|i live alone|me and my|me,? my|my (wife|husband|partner|boyfriend|girlfriend) and (i|me)\b)/.test(t);
    if (said) {
      // Only the phrase about who lives there: "it's me and my 2 kids in
      // Medford" -> "me and my 2 kids".
      const start = t.search(/\b(family of|\d{1,2} of us|[a-z]+ of us|\d{1,2} people|just me|i live alone|me and my|me,? my|my (wife|husband|partner|boyfriend|girlfriend) and (i|me))/);
      let phrase = t.slice(start).split(/[.;!?]|\b(in|at|from|near|but|because|so|who|we|she|he|they)\b/)[0];
      const n = readHousehold(phrase);
      if (n && n <= 20) steps.household = n;
    }
  }

  if (currentStep !== 'income' && /\b(i|we) (make|earn|bring in|get paid)|\b(my|our) (income|pay|salary|wages?) is|\bincome (is|of)\b/.test(t)) {
    const part = /\b(make|earn|bring in|get paid|income|pay|salary|wages?)\b(.*)$/.exec(t)?.[2] || '';
    const amount = readMoney(part);
    const period = readPeriod(part);
    if (amount != null && amount >= 100 && period) steps.income = { value: Math.round(amount * (PER_YEAR[period] || 1)), period };
  }

  if (currentStep !== 'bedrooms') {
    const bedrooms = readBedrooms(t);
    const rentPart = /\b(rent|budget|afford|pay)\b[^.]*?(under|up to|max(imum)?|about|around|of|is|at most|no more than)?\s*\$?\s*(\d[\d,]*(\.\d+)?\s*(k)?)/.exec(t);
    let maxRent = rentPart && !/\b(make|earn|income)\b/.test(rentPart[0]) && !/\b(rent|it) is\b/.test(rentPart[0]) ? readMoney(rentPart[3]) : null;
    // "a 2 bedroom apartment under $1,200"
    if (maxRent == null && /\b(apartment|place|rental|bedroom|br|studio|house)\b/.test(t)) {
      const cap = /\b(under|up to|less than|no more than|max(imum)?|at most|around|about)\s*\$\s*?(\d[\d,]*(\.\d+)?\s*(k)?)/.exec(t) || /\b(under|up to|less than|no more than|max(imum)?|at most)\s*(\d[\d,]*(\.\d+)?\s*(k)?)/.exec(t);
      if (cap) maxRent = readMoney(cap[3]);
    }
    if (maxRent != null && (maxRent < 100 || maxRent > 10000)) maxRent = null;
    if (bedrooms != null || maxRent != null) steps.bedrooms = { bedrooms, maxRent };
  }

  // Circumstances: positives only, from words that say so. A bare number is
  // not an age here, and "behind on rent" is not by itself a crisis.
  const circumstances = readCircumstances(t).filter((k) => {
    if (k === 'senior') return /\b(senior|elderly|retired|grandparent|over (60|sixty|62|65)|older than (60|62|65)|i'?m (6\d|7\d|8\d|9\d)|i am (6\d|7\d|8\d|9\d)|(6\d|7\d|8\d|9\d) years? old)\b/.test(t);
    if (k === 'crisis') return /\b(evict|shut ?off|disconnect|notice to (vacate|quit)|kicked out|have to leave|losing (my|our) (home|house|place|housing))/.test(t);
    if (k === 'children') return /\b(kids?|child(ren)?|son|daughter|baby|pregnant|expecting)\b/.test(t) && !/\bno (kids|children)\b/.test(t);
    if (k === 'veteran') return /\b(veteran|military|served in|army|navy|marines?|air force|coast guard|national guard)\b/.test(t);
    return true;
  });
  return { steps, circumstances };
}
