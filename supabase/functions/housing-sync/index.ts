// ---------------------------------------------------------------------------
// housing-sync — copies Range Lab rental listings into rental_listings
// ---------------------------------------------------------------------------
// The listings API has no county filter, serves 20 rows a page and throttles
// at about a minute's worth of pages (Retry-After: 60), so a live search of
// a five-county market came back partial. This function fills a stored copy
// instead (migration 0025; zack chose it 2026-12-21): each run reads a batch
// of cities in Annum's markets from web/config.js CITY_COUNTIES,
// oldest-synced first, inside a per-run request budget, and
// stops at the first throttle. The sync-listings workflow calls it on a
// schedule; web/housing.js fetchAreaListings() reads the result.
//
// Callable only with the project's service-role key (the workflow fetches
// it with SUPABASE_ACCESS_TOKEN), so nobody else can spend the API quota.
// Secrets: HOUSING_API_URL, HOUSING_API_KEY (shared with housing-search);
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
import { CITY_COUNTIES } from '../../../web/config.js';
import { areaCities, RENTAL_REGIONS } from '../../../web/housing.js';
import { upstreamTarget } from '../housing-search/index.ts';
import { SYNC_CATEGORIES } from '../../../web/range-resources.js';

// Annum's markets: the only counties stored. Orange County, CA has no
// listings in the API (state=CA total 0), so it is not walked.
export const MARKETS: Record<string, string[]> = {
  OR: RENTAL_REGIONS.OR,
  MN: ['Stearns', 'Benton', 'Sherburne'],
};
const STATES = ['OR', 'MN'];
// Resources also cover Orange County, CA (Range has resources there, though
// no rental listings).
export const RESOURCE_MARKETS: Record<string, string[]> = { ...MARKETS, CA: ['Orange'] };
const RESOURCES_MAX_AGE_MS = 24 * 3_600_000;
const PROBE_PATHS = ['resources', 'housing-resources'];
const BUDGET = Number(Deno.env.get('SYNC_REQUEST_BUDGET') ?? '80');
const MAX_ROWS_PER_CITY = 2000;

type City = { state_code: string; city: string; synced_at: string | null; attempted_at: string | null };

/**
 * Every city the sync covers: Annum's markets only (zack, 2026-12-21: "only
 * populate the database with resources in the ANNUM markets"). Elsewhere a
 * search still reads the live API.
 */
export function syncCities(): { state_code: string; city: string; priority: boolean }[] {
  const out: { state_code: string; city: string; priority: boolean }[] = [];
  for (const state of STATES) {
    for (const city of areaCities(state, MARKETS[state] ?? [], CITY_COUNTIES)) {
      out.push({ state_code: state, city, priority: true });
    }
  }
  return out;
}

/** Never-synced first (markets before the rest), then the stalest. */
export function pickOrder(cities: City[], priority: Set<string>): City[] {
  const key = (c: City) => `${c.state_code}|${c.city}`;
  return [...cities].sort((a, b) => {
    if ((a.synced_at == null) !== (b.synced_at == null)) return a.synced_at == null ? -1 : 1;
    const pa = priority.has(key(a)), pb = priority.has(key(b));
    if (pa !== pb) return pa ? -1 : 1;
    return String(a.synced_at ?? a.attempted_at ?? '').localeCompare(String(b.synced_at ?? b.attempted_at ?? ''));
  });
}

class Throttled extends Error {}

export async function syncRun(env: {
  restUrl: string;
  serviceKey: string;
  template: string;
  apiHeaders: Record<string, string>;
  budget?: number;
  now?: () => Date;
}) {
  const db = { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, 'Content-Type': 'application/json' };
  const now = env.now ?? (() => new Date());
  let budget = env.budget ?? BUDGET;
  const rest = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${env.restUrl}/${path}`, { ...init, headers: { ...db, ...(init.headers ?? {}) } });
    if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]}: ${res.status} ${await res.text()}`);
    return res;
  };

  // Register every city (new towns added to CITY_COUNTIES join here).
  const wanted = syncCities();
  await rest('rental_sync_cities?on_conflict=state_code,city', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify(wanted.map(({ state_code, city }) => ({ state_code, city }))),
  });
  const known: City[] = await (await rest('rental_sync_cities?select=state_code,city,synced_at,attempted_at')).json();
  const inScope = new Set(wanted.map((c) => `${c.state_code}|${c.city}`));
  const priority = new Set(wanted.filter((c) => c.priority).map((c) => `${c.state_code}|${c.city}`));
  const order = pickOrder(known.filter((c) => inScope.has(`${c.state_code}|${c.city}`)), priority);

  const page = async (url: string) => {
    if (budget <= 0) throw new Throttled('budget');
    budget--;
    const res = await fetch(url, { headers: env.apiHeaders });
    if (res.status === 429) {
      await res.body?.cancel();
      throw new Throttled('429');
    }
    if (!res.ok) throw new Error(`Housing API returned ${res.status}`);
    return await res.json();
  };

  const done: { city: string; state: string; stored: number; total: number }[] = [];
  let stoppedBy: string | null = null;
  for (const c of order) {
    const startedAt = now().toISOString();
    const target = upstreamTarget(env.template, new URLSearchParams({ state: c.state_code, city: c.city }));
    const sep = target.includes('?') ? '&' : '?';
    try {
      const first = await page(target);
      const rows: any[] = Array.isArray(first?.data) ? [...first.data] : [];
      const total = typeof first?.meta?.total === 'number' ? first.meta.total : rows.length;
      const size = rows.length;
      const end = Math.min(total, MAX_ROWS_PER_CITY);
      // Don't start a city the budget can't finish, unless it's the first.
      if (size && Math.ceil((end - size) / size) > budget && done.length) {
        stoppedBy = 'budget';
        break;
      }
      for (let offset = size; size > 0 && offset < end; offset += size) {
        const next = await page(`${target}${sep}offset=${offset}`);
        if (Array.isArray(next?.data)) rows.push(...next.data);
      }
      const seen = new Set<string>();
      const records = [];
      for (const raw of rows) {
        const id = raw?.id == null ? null : String(raw.id);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        records.push({ listing_id: id, state_code: c.state_code, city: c.city, raw, synced_at: startedAt });
      }
      for (let i = 0; i < records.length; i += 500) {
        await rest('rental_listings?on_conflict=state_code,listing_id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(records.slice(i, i + 500)),
        });
      }
      // Listings the API no longer has for this city.
      const q = `state_code=eq.${encodeURIComponent(c.state_code)}&city=eq.${encodeURIComponent(c.city)}&synced_at=lt.${encodeURIComponent(startedAt)}`;
      await rest(`rental_listings?${q}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      await rest(`rental_sync_cities?state_code=eq.${encodeURIComponent(c.state_code)}&city=eq.${encodeURIComponent(c.city)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ synced_at: startedAt, attempted_at: startedAt, api_total: total, stored: records.length, last_error: null }),
      });
      done.push({ city: c.city, state: c.state_code, stored: records.length, total });
    } catch (error) {
      const throttled = error instanceof Throttled;
      await rest(`rental_sync_cities?state_code=eq.${encodeURIComponent(c.state_code)}&city=eq.${encodeURIComponent(c.city)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ attempted_at: startedAt, last_error: throttled ? `stopped: ${(error as Error).message}` : String((error as Error).message).slice(0, 300) }),
      });
      if (throttled) {
        stoppedBy = (error as Error).message;
        break;
      }
    }
  }
  const remaining = order.length - done.length;
  return { synced: done, stopped_by: stoppedBy, cities_total: order.length, not_synced_this_run: remaining };
}

/**
 * The project's service-role key in any of its forms: the legacy JWT and the
 * newer sb_secret_ key are different strings for the same role, and the
 * function's env holds only one. Anything else is checked by asking Auth's
 * admin API, which answers only a service-role key.
 */
export async function isServiceKey(presented: string, serviceKey: string): Promise<boolean> {
  if (!presented) return false;
  if (presented === serviceKey) return true;
  const url = Deno.env.get('SUPABASE_URL');
  if (!url) return false;
  try {
    const res = await fetch(`${url}/auth/v1/admin/users?per_page=1`, {
      headers: { apikey: presented, Authorization: `Bearer ${presented}` },
    });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

type Area = { state_code: string; county: string; category: string; synced_at: string | null; attempted_at: string | null };

/**
 * One pass over Range's resource directory for Annum's markets: each county
 * and category (web/range-resources.js SYNC_CATEGORIES) older than a day is
 * read in full (100 a page) and replaces what was stored for it. Stops at
 * the first throttle or when the request budget runs out.
 */
export async function syncResources(env: {
  restUrl: string;
  serviceKey: string;
  template: string;
  apiHeaders: Record<string, string>;
  budget?: number;
  now?: () => Date;
}) {
  const db = { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, 'Content-Type': 'application/json' };
  const now = env.now ?? (() => new Date());
  let budget = env.budget ?? BUDGET;
  const rest = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${env.restUrl}/${path}`, { ...init, headers: { ...db, ...(init.headers ?? {}) } });
    if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]}: ${res.status} ${await res.text()}`);
    return res;
  };
  const wanted: Omit<Area, 'synced_at' | 'attempted_at'>[] = [];
  for (const [state_code, counties] of Object.entries(RESOURCE_MARKETS)) {
    for (const county of counties) for (const category of SYNC_CATEGORIES) wanted.push({ state_code, county, category });
  }
  await rest('range_resource_sync?on_conflict=state_code,county,category', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify(wanted),
  });
  const key = (a: { state_code: string; county: string; category: string }) => `${a.state_code}|${a.county}|${a.category}`;
  const inScope = new Set(wanted.map(key));
  const areas: Area[] = (await (await rest('range_resource_sync?select=state_code,county,category,synced_at,attempted_at')).json())
    .filter((a: Area) => inScope.has(key(a)))
    .filter((a: Area) => !a.synced_at || now().getTime() - Date.parse(a.synced_at) > RESOURCES_MAX_AGE_MS)
    .sort((a: Area, b: Area) => String(a.synced_at ?? '').localeCompare(String(b.synced_at ?? '')));

  const page = async (url: URL) => {
    if (budget <= 0) throw new Throttled('budget');
    budget--;
    const res = await fetch(url, { headers: env.apiHeaders });
    if (res.status === 429) {
      await res.body?.cancel();
      throw new Throttled('429');
    }
    if (!res.ok) throw new Error(`Range API returned ${res.status}`);
    return await res.json();
  };

  const done: string[] = [];
  let stoppedBy: string | null = null;
  for (const a of areas) {
    const startedAt = now().toISOString();
    const where = `state_code=eq.${encodeURIComponent(a.state_code)}&county=eq.${encodeURIComponent(a.county)}&category=eq.${encodeURIComponent(a.category)}`;
    try {
      const rows: any[] = [];
      let total = 0;
      for (let offset = 0; offset === 0 || offset < Math.min(total, 2000); offset += 100) {
        const url = new URL('/api/v1/resources', env.template);
        url.searchParams.set('state', a.state_code);
        url.searchParams.set('county', a.county);
        url.searchParams.set('category', a.category);
        url.searchParams.set('limit', '100');
        if (offset) url.searchParams.set('offset', String(offset));
        const body = await page(url);
        const data = Array.isArray(body?.data) ? body.data : [];
        total = typeof body?.meta?.total === 'number' ? body.meta.total : data.length;
        rows.push(...data);
        if (!data.length) break;
      }
      const records = rows
        .filter((r) => r?.id != null && (r.status == null || r.status === 'active'))
        .map((raw) => ({ resource_id: String(raw.id), state_code: a.state_code, county: a.county, category: a.category, raw, synced_at: startedAt }));
      for (let i = 0; i < records.length; i += 500) {
        await rest('range_resources?on_conflict=resource_id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(records.slice(i, i + 500)),
        });
      }
      await rest(`range_resources?${where}&synced_at=lt.${encodeURIComponent(startedAt)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      await rest(`range_resource_sync?${where}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ synced_at: startedAt, attempted_at: startedAt, api_total: total, stored: records.length, last_error: null }),
      });
      done.push(`${a.state_code} ${a.county} ${a.category}: ${records.length}/${total}`);
    } catch (error) {
      const throttled = error instanceof Throttled;
      await rest(`range_resource_sync?${where}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ attempted_at: startedAt, last_error: throttled ? `stopped: ${(error as Error).message}` : String((error as Error).message).slice(0, 300) }),
      });
      if (throttled) {
        stoppedBy = (error as Error).message;
        break;
      }
    }
  }
  return { synced: done, stopped_by: stoppedBy, due: areas.length };
}

export async function handler(request: Request): Promise<Response> {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const presented = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!serviceKey || !(await isServiceKey(presented, serviceKey))) {
    return new Response(JSON.stringify({ error: 'Not allowed.' }), { status: 401 });
  }
  const template = Deno.env.get('HOUSING_API_URL');
  const apiKey = Deno.env.get('HOUSING_API_KEY');
  if (!template) return new Response(JSON.stringify({ error: 'HOUSING_API_URL is not set.' }), { status: 503 });
  const headerName = Deno.env.get('HOUSING_API_KEY_HEADER') ?? 'X-Api-Key';
  const apiHeaders: Record<string, string> = {};
  if (apiKey) apiHeaders[headerName] = headerName.toLowerCase() === 'authorization' ? `Bearer ${apiKey}` : apiKey;
  // ?probe=resources|housing-resources: one read-only call to see the shape
  // of Range's resource endpoints before they are stored (2026-12-21).
  const probe = new URL(request.url).searchParams.get('probe');
  if (probe) {
    if (!PROBE_PATHS.includes(probe)) return new Response(JSON.stringify({ error: 'Unknown probe.' }), { status: 400 });
    const params = new URL(request.url).searchParams;
    const target = new URL(`/api/v1/${probe}`, template);
    for (const name of ['state', 'county', 'city', 'category', 'limit']) {
      const v = params.get(name);
      if (v && /^[A-Za-z0-9 .'-]{1,40}$/.test(v)) target.searchParams.set(name, v);
    }
    const res = await fetch(target, { headers: apiHeaders });
    const text = await res.text();
    let body: any = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
    return new Response(JSON.stringify({
      url: target.pathname + target.search,
      status: res.status,
      meta: body?.meta ?? null,
      keys: rows[0] ? Object.keys(rows[0]) : [],
      sample: rows.slice(0, 2),
      text: body ? undefined : text.slice(0, 500),
    }), { headers: { 'Content-Type': 'application/json' } });
  }
  if (new URL(request.url).searchParams.get('sync') === 'resources') {
    try {
      const result = await syncResources({
        restUrl: `${Deno.env.get('SUPABASE_URL')}/rest/v1`,
        serviceKey,
        template,
        apiHeaders,
        budget: Number(Deno.env.get('SYNC_RESOURCE_BUDGET') ?? '40'),
      });
      return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
    } catch (error) {
      return new Response(JSON.stringify({ error: (error as Error).message }), { status: 500 });
    }
  }
  try {
    const result = await syncRun({
      restUrl: `${Deno.env.get('SUPABASE_URL')}/rest/v1`,
      serviceKey,
      template,
      apiHeaders,
    });
    return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
  } catch (error) {
    return new Response(JSON.stringify({ error: (error as Error).message }), { status: 500 });
  }
}

if (import.meta.main) Deno.serve(handler);
