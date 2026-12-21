// ---------------------------------------------------------------------------
// housing-search — server-side proxy for the rental listings API
// ---------------------------------------------------------------------------
// The screener's rental-search path (web/housing.js) needs listings from a
// housing data API whose key must not ship to the browser: web/config.js is
// public, so anything in it is public. This function keeps the key here on
// the server. The frontend calls this function with the public anon key, and
// this function calls the real API with the private one.
//
// Configuration lives in function secrets (Dashboard -> Edge Functions ->
// Secrets, or `supabase secrets set`), never in the repo:
//
//   HOUSING_API_URL         The upstream endpoint. `{state}` and `{county}`
//                           placeholders are filled from the request, e.g.
//                           https://api.example.org/listings?state={state}&county={county}
//   HOUSING_API_KEY         The private API key.
//   HOUSING_API_KEY_HEADER  Header to carry the key (default X-Api-Key).
//                           Set to "Authorization" for APIs expecting
//                           "Bearer <key>" — the prefix is added here.
//
// Rows come back in the API's own shape ({data, meta}); web/housing.js maps
// field names. With `cities=` the function reads each named city in full and
// merges them (see the handler), because the API has no county filter.

// The screener is public and anonymous by design (no sign-in is ever
// required), so this proxy cannot demand a user JWT. What it can do is refuse
// to be a general-purpose tap on the private API:
//
//   * only the project's own publishable key is accepted (a PUBLISHABLE_KEY
//     secret overrides the built-in value after a key rotation),
//   * only the states the screener serves (ALLOWED_STATES, default OR,MN,CA),
//   * browsers only from the site's own origins (ALLOWED_ORIGINS, comma-
//     separated; default the GitHub Pages site and localhost previews),
//   * a per-caller rate limit well inside the upstream quota.
//
// The publishable key is public, so none of this stops a determined scraper
// on its own; together they stop the function being an open proxy for any
// state, from any website, at the API's full rate.
const DEFAULT_PUBLISHABLE_KEY = 'sb_publishable_uWoahvwMH3VYZ7n2egHi8Q_AJBUSZjQ';

const DEFAULT_ORIGINS = [
  'https://rangerzack.github.io',
  'http://localhost:8777',
  'http://127.0.0.1:8777',
];

function allowedOrigins(): string[] {
  const raw = Deno.env.get('ALLOWED_ORIGINS');
  return raw ? raw.split(',').map((o) => o.trim()).filter(Boolean) : DEFAULT_ORIGINS;
}

function allowedStates(): Set<string> {
  const raw = Deno.env.get('ALLOWED_STATES') ?? 'OR,MN,CA';
  return new Set(raw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = origin && allowedOrigins().includes(origin) ? origin : allowedOrigins()[0];
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    Vary: 'Origin',
  };
}

// Per-isolate sliding window. Edge isolates are recycled, so this is a speed
// bump rather than a guarantee; the upstream API's own quota is the backstop.
const RATE_LIMIT = Number(Deno.env.get('RATE_LIMIT_PER_MINUTE') ?? '20');
const hits = new Map<string, number[]>();

export function rateLimited(caller: string, now = Date.now()): boolean {
  const recent = (hits.get(caller) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(caller, recent);
  if (hits.size > 10_000) hits.clear();
  return recent.length > RATE_LIMIT;
}

export function resetRateLimit(): void {
  hits.clear();
}

// A county is a short place name. Anything else is not a screener request.
const COUNTY_RE = /^[A-Za-z .'-]{0,40}$/;

// Narrower searches the upstream API accepts, forwarded only when they look
// like what they claim to be. Without them the API returns the whole state,
// and a few pages of a 28,000-listing state rarely reach the person's area.
const PASSTHROUGH: Record<string, RegExp> = {
  city: /^[A-Za-z .'-]{1,40}$/,
  zip_code: /^\d{5}$/,
  lat: /^-?\d{1,3}(\.\d{1,6})?$/,
  lng: /^-?\d{1,3}(\.\d{1,6})?$/,
  radius: /^\d{1,3}(\.\d{1,2})?$/,
};

/** The upstream URL for this request, with any valid narrowing params. */
export function upstreamTarget(template: string, searchParams: URLSearchParams): string {
  let target = template
    .replace('{state}', encodeURIComponent((searchParams.get('state') ?? '').toUpperCase()))
    .replace('{county}', encodeURIComponent(searchParams.get('county') ?? ''));
  for (const [name, pattern] of Object.entries(PASSTHROUGH)) {
    const value = searchParams.get(name);
    if (value && pattern.test(value)) {
      target += `${target.includes('?') ? '&' : '?'}${name}=${encodeURIComponent(value)}`;
    }
  }
  return target;
}


// ---------------------------------------------------------------------------
// Reading every page
// ---------------------------------------------------------------------------
const CITY_RE = /^[A-Za-z .'-]{1,40}$/;
const MAX_CITIES = 80;
const MAX_ROWS_PER_CITY = 1500;
const MAX_ROWS_STATEWIDE = 500;
const CONCURRENCY = 6;
const CACHE_MS = 5 * 60_000;

/** The `cities` list the frontend sends, valid names only, deduplicated. */
export function citiesParam(searchParams: URLSearchParams): string[] {
  const raw = searchParams.get('cities');
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const city = part.trim();
    if (city && CITY_RE.test(city) && !out.includes(city)) out.push(city);
    if (out.length >= MAX_CITIES) break;
  }
  return out;
}

// One upstream request at a time per slot: a county is a dozen cities and a
// big city is twenty pages, and the upstream quota is per minute, so the
// requests queue instead of all leaving at once.
let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= CONCURRENCY) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

// Pages read recently, per isolate: a person flipping filters, or a second
// visitor from the same county, does not cost the quota again.
const pageCache = new Map<string, { at: number; body: unknown }>();
export function resetPageCache(): void {
  pageCache.clear();
}

// The upstream's own rate-limit headers, when it sends them, so a partial
// result can be traced to the quota (returned as meta.upstream_quota).
let quota: Record<string, string> = {};
function noteQuota(headers: Headers): void {
  const seen: Record<string, string> = {};
  for (const [name, value] of headers) {
    if (/ratelimit|retry-after|quota/i.test(name)) seen[name.toLowerCase()] = value;
  }
  if (Object.keys(seen).length) quota = seen;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Page = { ok: true; body: any } | { ok: false; status: number; raw: string | null; error: string };

/** One upstream page, retried on 429/5xx (the quota resets each minute). */
async function getPage(url: string, headers: Record<string, string>): Promise<Page> {
  const hit = pageCache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return { ok: true, body: hit.body };
  let last: Page = { ok: false, status: 502, raw: null, error: 'Could not reach the housing API.' };
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(RETRY_BASE_MS * 2 ** (attempt - 1));
    let res: Response;
    try {
      res = await slot(() => fetch(url, { headers }));
    } catch (error) {
      last = { ok: false, status: 502, raw: null, error: `Could not reach the housing API: ${(error as Error).message}` };
      continue;
    }
    const text = await res.text();
    noteQuota(res.headers);
    if (res.ok) {
      try {
        const body = JSON.parse(text);
        pageCache.set(url, { at: Date.now(), body });
        if (pageCache.size > 2000) pageCache.clear();
        return { ok: true, body };
      } catch {
        return { ok: false, status: 502, raw: null, error: 'The housing API sent something that is not JSON.' };
      }
    }
    noteQuota(res.headers);
    last = { ok: false, status: res.status, raw: text, error: `Housing API returned ${res.status}` };
    if (res.status !== 429 && res.status < 500) break;
    // A long Retry-After (the quota is per minute; Range sends 60) means the
    // page won't come back while the person waits: give up on it now and
    // let meta.partial say so, rather than hold the search for 40 seconds.
    const after = Number(res.headers.get('retry-after'));
    if (after > 5) break;
    if (after > 0 && attempt < 3) await sleep(after * RETRY_BASE_MS);
  }
  return last;
}
export let RETRY_BASE_MS = 1000;
export function setRetryBase(ms: number): void {
  RETRY_BASE_MS = ms;
}

type Read = {
  data: unknown[];
  total: number;
  partial: boolean;
  passthrough?: unknown;
  error?: string;
  status?: number;
  raw?: string | null;
};

/**
 * Every row of one search, following the {data, meta.total} pagination up to
 * `cap` rows. A page that still fails after retries marks the result partial
 * rather than silently shrinking it.
 */
export async function readAll(target: string, headers: Record<string, string>, cap: number): Promise<Read> {
  const first = await getPage(target, headers);
  if (!first.ok) return { data: [], total: 0, partial: true, error: first.error, status: first.status, raw: first.raw };
  const body = first.body;
  if (!body || !Array.isArray(body.data)) {
    // Not the paginated shape: a bare array is the rows; any other envelope
    // is passed through for web/housing.js to unwrap.
    const rows = Array.isArray(body) ? body : [];
    return { data: rows, total: rows.length, partial: false, passthrough: Array.isArray(body) ? undefined : body };
  }
  const data: unknown[] = [...body.data];
  const total = typeof body?.meta?.total === 'number' ? body.meta.total : data.length;
  const pageSize = body.data.length;
  let partial = false;
  if (pageSize > 0 && data.length < total) {
    const sep = target.includes('?') ? '&' : '?';
    const end = Math.min(total, cap);
    const offsets: number[] = [];
    for (let offset = (body.meta?.offset ?? 0) + pageSize; offset < end; offset += pageSize) offsets.push(offset);
    const pages = await Promise.all(offsets.map((offset) => getPage(`${target}${sep}offset=${offset}`, headers)));
    for (const page of pages) {
      if (page.ok && Array.isArray(page.body?.data)) data.push(...page.body.data);
      else partial = true;
    }
    if (total > cap) partial = true;
  }
  return { data, total, partial };
}

let cors: Record<string, string> = corsHeaders(null);

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

/** Returns an error response when the request may not use the proxy. */
export function guard(request: Request): Response | null {
  const origin = request.headers.get('Origin');
  if (origin && !allowedOrigins().includes(origin)) {
    return json({ error: 'This origin may not use housing search.' }, 403);
  }

  // The publishable key is public (it ships in web/config.js), so its value
  // is the default here; the secret only overrides it after a key rotation.
  const publishable = Deno.env.get('PUBLISHABLE_KEY') ?? DEFAULT_PUBLISHABLE_KEY;
  const presented = request.headers.get('apikey');
  if (presented !== publishable) {
    return json({ error: 'Missing or wrong API key.' }, 401);
  }

  const { searchParams } = new URL(request.url);
  const state = (searchParams.get('state') ?? '').toUpperCase();
  const county = searchParams.get('county') ?? '';
  if (!allowedStates().has(state)) {
    return json({ error: 'Housing search covers only the states Toto serves.' }, 400);
  }
  if (!COUNTY_RE.test(county)) {
    return json({ error: 'County is not valid.' }, 400);
  }

  const caller =
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    request.headers.get('cf-connecting-ip') ||
    'unknown';
  if (rateLimited(caller)) {
    return json({ error: 'Too many searches — wait a minute and try again.' }, 429);
  }
  return null;
}

export async function handler(request: Request): Promise<Response> {
  cors = corsHeaders(request.headers.get('Origin'));
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }
  if (request.method !== 'GET') {
    return json({ error: 'Only GET is supported' }, 405);
  }
  const refused = guard(request);
  if (refused) return refused;

  const upstreamUrl = Deno.env.get('HOUSING_API_URL');
  const apiKey = Deno.env.get('HOUSING_API_KEY');
  if (!upstreamUrl) {
    // Surfaced verbatim in the screener's error notice, so say what to do.
    return json(
      {
        error:
          'Housing search is not configured yet — set the HOUSING_API_URL ' +
          'and HOUSING_API_KEY secrets on the housing-search function in Supabase.',
      },
      503,
    );
  }

  const { searchParams } = new URL(request.url);
  const cities = citiesParam(searchParams);

  const headers: Record<string, string> = {};
  if (apiKey) {
    const headerName = Deno.env.get('HOUSING_API_KEY_HEADER') ?? 'X-Api-Key';
    headers[headerName] =
      headerName.toLowerCase() === 'authorization' ? `Bearer ${apiKey}` : apiKey;
  }

  // The upstream API has no county filter and returns the whole state
  // (~27,000 Oregon listings) 20 rows a page, so a statewide read of a few
  // hundred rows reached about one listing in ten in the person's county.
  // The frontend therefore names the cities of the counties searched
  // (`cities=Medford,Ashland,...`) and each one is read in full.
  if (cities.length) {
    const results = await Promise.all(cities.map((city) => {
      const params = new URLSearchParams(searchParams);
      params.delete('cities');
      params.set('city', city);
      return readAll(upstreamTarget(upstreamUrl, params), headers, MAX_ROWS_PER_CITY);
    }));
    if (results.every((r) => r.error)) {
      return json({ error: results[0].error }, results[0].status ?? 502);
    }
    const seen = new Set<unknown>();
    const data: unknown[] = [];
    for (const r of results) {
      for (const row of r.data) {
        const id = (row as { id?: unknown })?.id;
        if (id != null) {
          if (seen.has(id)) continue;
          seen.add(id);
        }
        data.push(row);
      }
    }
    const total = results.reduce((n, r) => n + r.total, 0);
    return new Response(
      JSON.stringify({
        data,
        meta: {
          total,
          returned: data.length,
          cities: cities.length,
          partial: results.some((r) => r.partial),
          upstream_quota: quota,
        },
      }),
      { status: 200, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' } },
    );
  }

  // No cities named (a market the city map doesn't cover yet): the old
  // statewide read, capped.
  const one = await readAll(upstreamTarget(upstreamUrl, searchParams), headers, MAX_ROWS_STATEWIDE);
  if (one.error && !one.data.length) {
    if (one.raw != null) {
      return new Response(one.raw, { status: one.status ?? 502, headers: { ...cors, 'Content-Type': 'application/json' } });
    }
    return json({ error: one.error }, one.status ?? 502);
  }
  if (one.passthrough !== undefined) {
    return new Response(JSON.stringify(one.passthrough), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
    });
  }
  return new Response(
    JSON.stringify({ data: one.data, meta: { total: one.total, returned: one.data.length, partial: one.partial } }),
    { status: 200, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' } },
  );
}

if (import.meta.main) Deno.serve(handler);
