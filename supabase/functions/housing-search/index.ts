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
// The upstream response body passes through untouched: web/housing.js
// already unwraps envelopes and maps field names, so this function has no
// opinions about the API's shape.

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
  const target = upstreamTarget(upstreamUrl, searchParams);

  const headers: Record<string, string> = {};
  if (apiKey) {
    const headerName = Deno.env.get('HOUSING_API_KEY_HEADER') ?? 'X-Api-Key';
    headers[headerName] =
      headerName.toLowerCase() === 'authorization' ? `Bearer ${apiKey}` : apiKey;
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, { headers });
  } catch (error) {
    return json(
      { error: `Could not reach the housing API: ${(error as Error).message}` },
      502,
    );
  }

  let body = await upstream.text();

  // A page-capped API (Range Lab caps JSON at 100 rows) would silently drop
  // everything past the first page while the frontend narrows client-side —
  // "no rentals found" with rentals sitting on page two. When the response
  // carries the {data, meta.total} pagination shape, follow it, up to a cap
  // that stays well inside the per-minute quota. Anything else passes
  // through untouched.
  if (upstream.ok) {
    try {
      const parsed = JSON.parse(body);
      if (
        parsed &&
        Array.isArray(parsed.data) &&
        typeof parsed?.meta?.total === 'number' &&
        parsed.data.length < parsed.meta.total
      ) {
        // The API serves 20 rows a page, so 500 rows is 25 requests. They are
        // fetched in parallel so a search does not wait on them one by one.
        const MAX_ROWS = 500;
        const sep = target.includes('?') ? '&' : '?';
        const pageSize = parsed.data.length;
        const start = (parsed.meta.offset ?? 0) + pageSize;
        const end = Math.min(parsed.meta.total, MAX_ROWS);
        const offsets: number[] = [];
        for (let offset = start; pageSize > 0 && offset < end; offset += pageSize) offsets.push(offset);
        const pages = await Promise.all(offsets.map(async (offset) => {
          try {
            const next = await fetch(`${target}${sep}offset=${offset}`, { headers });
            if (!next.ok) return [];
            const nextPage = await next.json();
            return Array.isArray(nextPage?.data) ? nextPage.data : [];
          } catch {
            return [];
          }
        }));
        for (const rows of pages) parsed.data.push(...rows);
        body = JSON.stringify(parsed);
      }
    } catch {
      /* not JSON or an unexpected shape — pass through as-is */
    }
  }

  // Listings change often but not by the minute; a short cache absorbs a
  // burst of screeners without hammering the upstream API's quota. Errors
  // must never be cached — that would defeat the UI's "Try again".
  const cache: Record<string, string> = upstream.ok ? { 'Cache-Control': 'public, max-age=300' } : {};
  return new Response(body, {
    status: upstream.status,
    headers: {
      ...cors,
      'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
      ...cache,
    },
  });
}

if (import.meta.main) Deno.serve(handler);
