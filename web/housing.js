// ---------------------------------------------------------------------------
// Housing search
// ---------------------------------------------------------------------------
// The second half of the "I'm looking to rent" fork: instead of screening
// assistance programs, this fetches actual rental listings from the housing
// data API configured in config.js and narrows them to the person's county
// and household.
//
// Like matcher.js, nothing here touches the DOM — app.js renders what this
// returns, so the fetch/normalize/screen pipeline is testable on its own.
//
// The module doesn't assume one particular API. Whatever the endpoint
// returns is passed through normalizeListing(), which maps the field names
// APIs commonly use onto one internal shape:
//
//   { id, name, address, city, county, state, zip, rent, bedrooms,
//     bathrooms, url, phone, email, type, availability, subsidized }
//
// If your API uses names not covered below, add them to FIELD_ALIASES —
// that one table is the only thing to edit when wiring a new source.

// Order matters: the first key present on the raw record wins.
const FIELD_ALIASES = {
  id: ['id', 'listing_id', 'listingId', 'property_id', 'propertyId', 'uuid', 'slug'],
  name: [
    'name', 'title', 'property_name', 'propertyName', 'listing_name',
    'building_name', 'community_name', 'development_name',
  ],
  address: [
    'address', 'street_address', 'streetAddress', 'address1', 'address_line1',
    'full_address', 'location',
  ],
  city: ['city', 'town', 'locality'],
  county: ['county', 'county_name', 'countyName'],
  state: ['state', 'state_code', 'stateCode', 'state_abbr', 'region'],
  zip: ['zip', 'zipcode', 'zip_code', 'postal_code', 'postalCode'],
  rent: [
    'rent', 'price', 'monthly_rent', 'monthlyRent', 'rent_amount',
    'min_rent', 'rent_min', 'asking_rent',
  ],
  bedrooms: ['bedrooms', 'beds', 'br', 'num_bedrooms', 'bedroom_count'],
  bathrooms: ['bathrooms', 'baths', 'ba', 'num_bathrooms'],
  url: ['url', 'link', 'listing_url', 'listingUrl', 'detail_url', 'details_url', 'website', 'web_url'],
  phone: ['phone', 'phone_number', 'phoneNumber', 'contact_phone', 'telephone'],
  email: ['email', 'contact_email', 'contactEmail'],
  type: ['type', 'property_type', 'propertyType', 'housing_type', 'category'],
  photo: [
    'photo', 'image', 'photo_url', 'photoUrl', 'image_url', 'imageUrl',
    'thumbnail', 'thumbnail_url', 'picture', 'photos', 'images',
  ],
  availability: ['availability', 'available', 'available_date', 'availableDate', 'status'],
  subsidized: [
    'subsidized', 'is_subsidized', 'affordable', 'income_restricted',
    'incomeRestricted', 'lihtc', 'section8',
  ],
};

// "$1,250/mo", "1250-1400", 1250 → 1250. The first number in a range is the
// advertised floor, which is the honest figure to sort and flag on.
function parseMoney(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const match = String(value).match(/\d[\d,]*(\.\d+)?/);
  return match ? Number(match[0].replace(/,/g, '')) : null;
}

// APIs carry photos as a URL string or an array of them (sometimes objects
// with a url/href field); the cards show one, so take the first usable URL.
function parsePhoto(value) {
  const first = Array.isArray(value) ? value[0] : value;
  const url =
    typeof first === 'string' ? first : first && (first.url || first.href) ? first.url || first.href : null;
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;
}

// "Studio" and "efficiency" are zero-bedroom units, not missing data.
function parseBedrooms(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value);
  if (/studio|efficiency/i.test(text)) return 0;
  const match = text.match(/\d+/);
  return match ? Number(match[0]) : null;
}

/** Maps one raw API record onto the internal listing shape. */
// Property types arrive as API enums — "SINGLE__FAMILY", "MULTI_FAMILY",
// "OTHER". Those are database values, not words anyone says, and they were
// reaching people on the results page ("Studio · OTHER · Active"). Known
// values get the word a person would use; anything unrecognised is
// title-cased; and placeholders that carry no information at all are dropped
// rather than shown, because "OTHER" tells somebody nothing about a home.
const TYPE_WORDS = {
  single_family: 'House',
  multi_family: 'Apartment',
  apartment: 'Apartment',
  condo: 'Condo',
  condominium: 'Condo',
  townhouse: 'Townhouse',
  townhome: 'Townhouse',
  duplex: 'Duplex',
  triplex: 'Triplex',
  fourplex: 'Fourplex',
  manufactured: 'Manufactured home',
  mobile_home: 'Manufactured home',
  manufactured_home: 'Manufactured home',
  cabin: 'Cabin',
  cottage: 'Cottage',
  studio: 'Studio',
  room: 'Room',
};
const EMPTY_TYPES = new Set(['other', 'unknown', 'n_a', 'na', 'none', 'null', 'undefined']);

export function humanizeType(value) {
  if (value == null || value === '') return null;
  // Collapses the doubled underscores the feed emits ("SINGLE__FAMILY").
  const key = String(value).trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/_+/g, '_');
  if (!key || EMPTY_TYPES.has(key)) return null;
  if (TYPE_WORDS[key]) return TYPE_WORDS[key];
  return key
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Turns an availability value into a sentence.
 *
 * The feed mixes status words ("available", "Active") with dates ("2026-08-19",
 * "aug 19"), and both were being printed verbatim — including the lowercase
 * month. Anything it cannot read is returned trimmed rather than dropped: an
 * unrecognised note may still mean something to the person reading it.
 */
export function humanizeAvailability(value, now = new Date()) {
  if (value == null || value === '') return null;
  const raw = String(value).trim();
  if (!raw) return null;

  // Unix timestamps (seconds or milliseconds): the feed sends some dates as
  // raw numbers, which showed up on cards as "1797811200000".
  if (/^\d{10}(\d{3})?$/.test(raw)) {
    const when = new Date(raw.length === 10 ? Number(raw) * 1000 : Number(raw));
    if (Number.isNaN(when.getTime())) return null;
    if (when <= now) return 'Available now';
    const label = `Available ${MONTHS[when.getUTCMonth()]} ${when.getUTCDate()}`;
    return when.getUTCFullYear() === now.getUTCFullYear() ? label : `${label}, ${when.getUTCFullYear()}`;
  }

  const key = raw.toLowerCase();
  if (/^(now|available|active|available now|vacant|ready|immediately)$/.test(key)) return 'Available now';
  if (/^(unavailable|inactive|rented|leased|occupied|pending)$/.test(key)) return null;

  // ISO or slash dates.
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const month = MONTHS[Number(iso[2]) - 1];
    return month ? `Available ${month} ${Number(iso[3])}` : `Available ${raw}`;
  }
  // "aug 19", "August 19", "Aug 19 2026" — fix the casing and prefix it.
  const named = raw.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})/);
  if (named) {
    const month = MONTHS.find((m) => named[1].toLowerCase().startsWith(m.toLowerCase()));
    if (month) return `Available ${month} ${Number(named[2])}`;
  }
  if (/^available\b/i.test(raw)) {
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }
  return raw;
}

// The feed mixes in office, retail and warehouse space for lease. Someone
// looking for a home should never see those, so a listing that says it is
// commercial is dropped. This is evidence, not a gap: a listing that says
// nothing about its use stays.
const COMMERCIAL_TYPE = /commercial|office|retail|industrial|warehouse|land|parking/i;
const COMMERCIAL_TEXT = new RegExp([
  String.raw`\bcommercial\b`, String.raw`\b(?:office|retail|warehouse|restaurant|shop|industrial)\s+(?:space|suite|building|bay)s?\b`,
  String.raw`\bclass\s+a\s+office\b`, String.raw`\bprofessional\s+office\b`, String.raw`\bexecutive\s+suites?\b`,
  String.raw`\bindustrial\s+park\b`, String.raw`\bturnkey\s+restaurant\b`, String.raw`\bmixed[\s-]+use\s+shop\b`,
  String.raw`\bgarage\s*\/\s*shop\b`, String.raw`\blease\s+opportunity\b`,
  String.raw`\b(?:three|four|five|[3-9])(?:\s*(?:-|–|to)\s*(?:[3-9]|ten))?[\s-]*(?:yr|year)s?\s+lease\b`,
].join('|'), 'i');
// Only in a listing's own name: "great storage space" in a home's
// description is a selling point, "Storage Space for rent" is not a home.
const COMMERCIAL_NAME = /\bstorage\s+(?:space|unit)s?\b/i;
// "323 Commercial St" is an address, not a use.
const COMMERCIAL_STREET = /\bcommercial\s+(?:st|street|ave|avenue|way|rd|road|dr|drive|blvd|boulevard|ln|lane)\b\.?/gi;
const RESIDENTIAL_NAME = /\b(?:bed(?:room)?s?|br|studio|home|house|apartment|apt|townho(?:use|me)|condo|duplex|cottage)\b/i;

export function isNonResidential(raw) {
  if (!raw || typeof raw !== 'object') return false;
  const declared = [raw.category, raw.listing_type, raw.use, raw.usage].filter(Boolean).join(' ');
  if (declared && COMMERCIAL_TYPE.test(declared) && !/residential/i.test(declared)) return true;
  const name = String(raw.property_name ?? raw.name ?? raw.title ?? '').replace(COMMERCIAL_STREET, '');
  if (COMMERCIAL_NAME.test(name)) return true;
  const text = [name, raw.description, raw.full_description].filter(Boolean).join(' ').replace(COMMERCIAL_STREET, '');
  if (!COMMERCIAL_TEXT.test(text)) return false;
  const beds = Number.parseFloat(raw.beds ?? raw.bedrooms);
  if (beds >= 1 && !COMMERCIAL_TEXT.test(name)) return false;
  // A home that mentions a commercial district nearby is still a home: its
  // own name says so. A listing whose name is a home but whose text sells
  // office or retail space is the feed's commercial stock and goes.
  if (RESIDENTIAL_NAME.test(name) && !COMMERCIAL_TEXT.test(name)) return false;
  return true;
}

export function normalizeListing(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (isNonResidential(raw)) return null;

  const listing = {};
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    const key = aliases.find((k) => raw[k] != null && raw[k] !== '');
    listing[field] = key ? raw[key] : null;
  }

  listing.rent = parseMoney(listing.rent);
  listing.bedrooms = parseBedrooms(listing.bedrooms);
  // Baths arrive as 1, "1.5", or "2 baths" — first number wins.
  if (listing.bathrooms != null && typeof listing.bathrooms !== 'number') {
    const match = String(listing.bathrooms).match(/\d+(\.\d+)?/);
    listing.bathrooms = match ? Number(match[0]) : null;
  }
  listing.photo = parsePhoto(listing.photo);
  // Both of these ship straight to the results page, so they are made
  // readable here rather than at every render site.
  listing.type = humanizeType(listing.type);
  listing.availability = humanizeAvailability(listing.availability);
  listing.subsidized =
    listing.subsidized === true ||
    /^(yes|true|y|1)$/i.test(String(listing.subsidized ?? ''));

  // A record with neither a name nor an address can't be shown or acted on.
  if (!listing.name && !listing.address) return null;
  if (!listing.name) listing.name = listing.address;

  return listing;
}

/**
 * Finds the array of records in whatever envelope the API wraps it in:
 * a bare array, {listings: [...]}, {data: {results: [...]}}, and so on.
 */
export function extractListings(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];

  const keys = ['listings', 'results', 'items', 'properties', 'records', 'rows', 'units', 'data'];
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  // One level of nesting covers the common {data: {listings: [...]}} shape.
  if (payload.data && typeof payload.data === 'object') {
    return extractListings(payload.data);
  }
  return [];
}

/**
 * Fetches and normalizes listings from the configured endpoint.
 *
 * If the URL contains `{state}` or `{county}` placeholders they are filled
 * in, so an API that filters server-side can be pointed at directly
 * (e.g. `https://api.example.org/listings?state={state}&county={county}`).
 * Without placeholders the endpoint is fetched as-is and screenListings()
 * narrows the results client-side either way.
 */
export async function fetchListings({ url, headers = {}, state, county, cities = [] }) {
  if (!url || url.startsWith('PASTE_')) {
    throw new Error('MISSING_HOUSING_API');
  }

  let target = url
    .replace('{state}', encodeURIComponent(state || ''))
    .replace('{county}', encodeURIComponent(county || ''));
  // The API has no county filter: a statewide read reaches only a sample of
  // ~27,000 rows, so the housing-search function reads each named city in
  // full instead (see areaCities()).
  if (cities.length) {
    target += `${target.includes('?') ? '&' : '?'}cities=${encodeURIComponent(cities.join(','))}`;
  }

  const response = await fetch(target, { headers });
  if (!response.ok) {
    // The housing-search edge function explains its failures in an {error}
    // body ("not configured yet — set the ... secrets"); showing that beats
    // a bare status code.
    let detail = `Housing API returned ${response.status} ${response.statusText}`;
    try {
      const body = await response.json();
      if (body && (body.error || body.message)) detail = String(body.error || body.message);
    } catch {
      /* not JSON — keep the status line */
    }
    throw new Error(detail);
  }

  return extractListings(await response.json())
    .map(normalizeListing)
    .filter(Boolean);
}

// How old a stored city may be before the search reads it live instead.
export const STORED_MAX_AGE_DAYS = 7;

const inList = (values) => `in.(${values.map((v) => `"${String(v).replace(/["\\]/g, '')}"`).join(',')})`;

/**
 * Listings for an area, read from the stored copy (rental_listings, filled
 * by the housing-sync function) for every city synced in the last
 * STORED_MAX_AGE_DAYS, and live through housing-search for the rest. The
 * live API throttles a big area; the stored copy never does. Any failure of
 * the stored read falls back to a live read, so a missing table or an
 * unfinished sync costs nothing.
 */
export async function fetchAreaListings({ restUrl, url, headers = {}, state, county, cities = [], now = Date.now() }) {
  if (!restUrl || !cities.length) return fetchListings({ url, headers, state, county, cities });
  let fresh = [];
  let rows = [];
  try {
    const st = encodeURIComponent(String(state || '').toUpperCase());
    const since = new Date(now - STORED_MAX_AGE_DAYS * 86_400_000).toISOString();
    const synced = await fetch(
      `${restUrl}/rental_sync_cities?select=city&state_code=eq.${st}&city=${encodeURIComponent(inList(cities))}&synced_at=gte.${encodeURIComponent(since)}`,
      { headers },
    );
    if (!synced.ok) throw new Error(`sync state ${synced.status}`);
    fresh = (await synced.json()).map((r) => r.city);
    const PAGE = 1000;
    for (let offset = 0; fresh.length; offset += PAGE) {
      const res = await fetch(
        `${restUrl}/rental_listings?select=raw&state_code=eq.${st}&city=${encodeURIComponent(inList(fresh))}&order=listing_id&limit=${PAGE}&offset=${offset}`,
        { headers },
      );
      if (!res.ok) throw new Error(`stored listings ${res.status}`);
      const page = await res.json();
      rows.push(...page.map((r) => r.raw));
      if (page.length < PAGE) break;
    }
  } catch {
    return fetchListings({ url, headers, state, county, cities });
  }
  const stored = rows.map(normalizeListing).filter(Boolean);
  const rest = cities.filter((c) => !fresh.includes(c));
  if (!rest.length) return stored;
  try {
    return [...stored, ...(await fetchListings({ url, headers, state, county, cities: rest }))];
  } catch (error) {
    if (stored.length) return stored;
    throw error;
  }
}

/** Rent at the common 30%-of-gross-income affordability guideline. */
export function monthlyBudget(annualIncome) {
  if (annualIncome == null) return null;
  return (annualIncome / 12) * 0.3;
}

const STATE_NAMES = { oregon: 'OR', minnesota: 'MN' };

// Exclude only on a state we can definitely read as different. A value in a
// format we can't parse ("Ore.", "Oregon (OR)") is unknown, and unknown
// keeps the listing in — same principle as everywhere else in this module.
function sameState(listingState, code) {
  const raw = String(listingState).trim();
  if (/^[A-Za-z]{2}$/.test(raw)) return raw.toUpperCase() === code;
  const mapped = STATE_NAMES[raw.toLowerCase()];
  return mapped ? mapped === code : true;
}

function sameCounty(listingCounty, county) {
  const strip = (v) => String(v).toLowerCase().replace(/\s+county$/, '').trim();
  return strip(listingCounty) === strip(county);
}

/** "Studio", "2 bedrooms" — shared by the wizard chips and result cards. */
export function bedroomsLabel(bedrooms) {
  if (bedrooms == null) return null;
  if (bedrooms === 0) return 'Studio';
  return `${bedrooms} bedroom${bedrooms === 1 ? '' : 's'}`;
}

/**
 * Narrows listings to the person's answers and sorts them cheapest first.
 *
 * The same principle as the program matcher applies to MISSING information:
 * a listing without a county stays in (the API may already be scoped), one
 * without a bedroom count passes any size test, and one without a rent
 * figure sorts last rather than disappearing.
 *
 * The search preferences themselves work the way people search:
 *   - bedrooms and bathrooms are FLOORS, not exact sizes — someone who can
 *     live in a studio can live in a 1-bedroom, and max rent is what caps
 *     the search from above;
 *   - maxRent is a hard ceiling, because the person set it as one.
 *
 * `countiesForCity` covers APIs (like Range Lab's) whose records carry a
 * city but no county: given (city, state) it returns the county name(s)
 * that city sits in, or null when unknown — and unknown keeps the listing.
 * `answers.counties` may name several local-area counties; a listing in any
 * of them stays.
 *
 * @returns {{listing: object, affordable: boolean|null}[]}
 */
// Rental search areas wider than one county. Annum's Oregon market is
// Jackson, Josephine, Douglas, Coos and Curry (zack, 2026-12-21), so picking
// any of them searches all five unless the person turns "Include nearby
// counties" off. Each card names its city, so distance stays visible.
export const RENTAL_REGIONS = {
  OR: ['Jackson', 'Josephine', 'Douglas', 'Coos', 'Curry'],
};

/**
 * Whether this search takes in the rest of the person's market region: on
 * unless they turned it off (zack, 2026-12-21, replacing "own county by
 * default" from 2026-12-20).
 */
export function includesNearby(answers) {
  return answers?.nearby !== false;
}

const normCounty = (c) => String(c).toLowerCase().replace(/\s+county$/, '').trim();

/** The wider region a county belongs to, beyond the counties picked (empty if none). */
export function nearbyCounties(state, counties) {
  const picked = (counties || []).filter(Boolean);
  const region = RENTAL_REGIONS[String(state || '').toUpperCase()] || [];
  if (!picked.some((c) => region.some((r) => normCounty(r) === normCounty(c)))) return [];
  return region.filter((r) => !picked.some((c) => normCounty(c) === normCounty(r)));
}

// "st. cloud" -> "St. Cloud", "o'brien" -> "O'Brien": the API matches city
// names case-sensitively, and CITY_COUNTIES keys are lowercase.
function cityName(key) {
  return String(key).replace(/(^|[\s'.-])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

/**
 * The cities to ask the listings API for: every city the city map places in
 * the counties this search covers (own county, plus the region when
 * `nearby`). Empty when the map knows none of them, which falls back to a
 * statewide read.
 */
export function areaCities(state, counties, cityMap, { nearby = false } = {}) {
  const byState = (cityMap || {})[String(state || '').toUpperCase()] || {};
  // The person's own counties first: the API's per-minute quota can cut a
  // big search short, and the pages it drops should be the nearby ones.
  const out = [];
  for (const county of rentalCounties(state, counties, { nearby }).map(normCounty)) {
    for (const [key, inCounties] of Object.entries(byState)) {
      const name = cityName(key);
      if (!out.includes(name) && inCounties.some((c) => normCounty(c) === county)) out.push(name);
    }
  }
  return out;
}

/**
 * The counties a rental search covers for these picks: the person's own
 * counties, plus the wider region when `nearby` (see includesNearby()).
 */
export function rentalCounties(state, counties, { nearby = false } = {}) {
  const picked = (counties || []).filter(Boolean);
  return nearby ? [...new Set([...picked, ...nearbyCounties(state, picked)])] : picked;
}

// A monthly rent under this is a placeholder in the feed ($1 listings), not a
// price: it is kept (never hide on missing information) but treated as "rent
// not confirmed" so it neither tops the cheapest-first list nor claims to sit
// $1,199 under someone's cap.
export const PLAUSIBLE_MIN_RENT = 100;

export function screenListings(listings, answers, countiesForCity) {
  const budget = monthlyBudget(answers.income);
  const floor = (v) => (v == null || v === 'any' ? null : Number(v));
  const minBeds = floor(answers.bedrooms);
  const minBaths = floor(answers.bathrooms);
  const maxRent = answers.maxRent != null ? Number(answers.maxRent) : null;
  const wantedCounties = rentalCounties(
    answers.state,
    Array.isArray(answers.counties) && answers.counties.length
      ? answers.counties
      : answers.county
        ? [answers.county]
        : [],
    { nearby: includesNearby(answers) },
  );

  const inWantedCounty = (county) => wantedCounties.some((c) => sameCounty(county, c));

  const results = [];
  for (const listing of listings) {
    if (listing.state && answers.state && !sameState(listing.state, answers.state)) continue;
    if (listing.county && wantedCounties.length && !inWantedCounty(listing.county)) continue;

    // No county on the record: resolve it from the city where we can. A city
    // the map doesn't know stays in the results rather than vanishing, but is
    // marked unplaced so it sorts after listings we know are in the area.
    let placed = wantedCounties.length ? null : true;
    if (listing.county && wantedCounties.length) placed = true;
    if (!listing.county && listing.city && wantedCounties.length && countiesForCity) {
      const counties = countiesForCity(listing.city, listing.state || answers.state);
      if (counties && !counties.some(inWantedCounty)) continue;
      if (counties) placed = true;
    }

    if (minBeds != null && listing.bedrooms != null && listing.bedrooms < minBeds) continue;
    if (minBaths != null && listing.bathrooms != null && listing.bathrooms < minBaths) continue;
    if (maxRent != null && listing.rent != null && listing.rent > maxRent) continue;

    const rentSuspect = listing.rent != null && listing.rent < PLAUSIBLE_MIN_RENT;
    results.push({
      listing,
      affordable:
        listing.rent != null && !rentSuspect && budget != null ? listing.rent <= budget : null,
      placed,
      rentSuspect,
    });
  }

  // Listings known to be in the area first, then the ones whose city we could
  // not place; within each, real rents cheapest first, unconfirmed rents last.
  results.sort((a, b) => {
    if ((a.placed === true) !== (b.placed === true)) return a.placed === true ? -1 : 1;
    if (a.rentSuspect !== b.rentSuspect) return a.rentSuspect ? 1 : -1;
    const aRent = a.listing.rent ?? Infinity;
    const bRent = b.listing.rent ?? Infinity;
    if (aRent !== bRent) return aRent - bRent;
    return String(a.listing.name).localeCompare(String(b.listing.name));
  });

  return results;
}
