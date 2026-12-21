// Run with: deno test --allow-env --allow-read supabase/functions
import { assertEquals } from 'jsr:@std/assert@1';
import { pickOrder, syncCities, syncRun } from './index.ts';

Deno.test("the sync stores only Annum's markets", () => {
  const cities = syncCities().map((c) => c.city);
  assertEquals(cities[0], 'Medford');
  for (const c of ['Grants Pass', 'Roseburg', 'Coos Bay', 'Brookings', 'Saint Cloud', 'Sauk Rapids', 'Elk River']) {
    if (!cities.includes(c)) throw new Error(`missing ${c}`);
  }
  for (const c of ['Portland', 'Eugene', 'Klamath Falls', 'Brainerd', 'Saint Paul']) {
    if (cities.includes(c)) throw new Error(`${c} is outside Annum's markets`);
  }
});

Deno.test('never-synced cities first, then the stalest', () => {
  const c = (city: string, synced_at: string | null) => ({ state_code: 'OR', city, synced_at, attempted_at: null });
  const order = pickOrder([c('A', '2026-12-02'), c('B', null), c('C', '2026-12-01'), c('D', null)], new Set(['OR|D']));
  assertEquals(order.map((x) => x.city), ['D', 'B', 'C', 'A']);
});

// Fake PostgREST + fake API in one fetch.
function world(sizes: Record<string, number>, throttleAfter = Infinity) {
  const listings = new Map<string, any>();
  const sync = new Map<string, any>();
  const real = globalThis.fetch;
  let apiCalls = 0;
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    if (url.host === 'api.test') {
      apiCalls++;
      if (apiCalls > throttleAfter) return new Response('{}', { status: 429 });
      const city = url.searchParams.get('city') ?? '';
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const total = sizes[city] ?? 0;
      const data = Array.from({ length: Math.max(0, Math.min(20, total - offset)) }, (_, i) => ({ id: `${city}-${offset + i}`, city }));
      return new Response(JSON.stringify({ data, meta: { total, limit: 20, offset } }));
    }
    const table = url.pathname.split('/').pop();
    const p = url.searchParams;
    const eq = (k: string) => decodeURIComponent(p.get(k)?.replace(/^eq\./, '') ?? '');
    if (table === 'rental_sync_cities' && method === 'POST') {
      for (const r of JSON.parse(String(init.body))) {
        const k = `${r.state_code}|${r.city}`;
        if (!sync.has(k)) sync.set(k, { ...r, synced_at: null, attempted_at: null });
      }
      return new Response(null, { status: 201 });
    }
    if (table === 'rental_sync_cities' && method === 'GET') return new Response(JSON.stringify([...sync.values()]));
    if (table === 'rental_sync_cities' && method === 'PATCH') {
      Object.assign(sync.get(`${eq('state_code')}|${eq('city')}`), JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }
    if (table === 'rental_listings' && method === 'POST') {
      for (const r of JSON.parse(String(init.body))) listings.set(`${r.state_code}|${r.listing_id}`, r);
      return new Response(null, { status: 201 });
    }
    if (table === 'rental_listings' && method === 'DELETE') {
      const before = p.get('synced_at')!.replace(/^lt\./, '');
      for (const [k, r] of listings) if (r.city === eq('city') && r.synced_at < before) listings.delete(k);
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected ${method} ${url}`);
  }) as typeof fetch;
  return { listings, sync, restore: () => { globalThis.fetch = real; }, calls: () => apiCalls };
}

const env = (budget: number, at = '2026-12-21T19:00:00.000Z') => ({
  restUrl: 'https://db.test/rest/v1',
  serviceKey: 'service',
  template: 'https://api.test/properties?state={state}',
  apiHeaders: {},
  budget,
  now: () => new Date(at),
});

Deno.test('stores every listing of each city it reaches and records the city as synced', async () => {
  const w = world({ Medford: 371, Ashland: 151 });
  try {
    const result = await syncRun(env(30));
    assertEquals(result.synced[0], { city: 'Medford', state: 'OR', stored: 371, total: 371 });
    assertEquals(result.synced[1].stored, 151);
    assertEquals(w.sync.get('OR|Medford').synced_at, '2026-12-21T19:00:00.000Z');
    assertEquals([...w.listings.values()].filter((r) => r.city === 'Medford').length, 371);
    assertEquals(w.calls() <= 30, true);
  } finally {
    w.restore();
  }
});

Deno.test('a throttle stops the run without storing a half-read city', async () => {
  const w = world({ Medford: 371 }, 5);
  try {
    const result = await syncRun(env(100));
    assertEquals(result.stopped_by, '429');
    assertEquals(w.listings.size, 0);
    assertEquals(w.sync.get('OR|Medford').synced_at, null);
  } finally {
    w.restore();
  }
});

Deno.test('a resync drops listings the API no longer has', async () => {
  const w = world({ Medford: 3 });
  try {
    await syncRun(env(3, '2026-12-21T19:00:00.000Z'));
    w.listings.set('OR|gone', { listing_id: 'gone', state_code: 'OR', city: 'Medford', raw: {}, synced_at: '2026-12-20T00:00:00.000Z' });
    w.sync.get('OR|Medford').synced_at = null;
    await syncRun(env(1000, '2026-12-21T20:00:00.000Z'));
    assertEquals(w.listings.has('OR|gone'), false);
    assertEquals(w.listings.size, 3);
  } finally {
    w.restore();
  }
});

Deno.test('accepts the env key, or a key Auth admin accepts, and nothing else', async () => {
  const { isServiceKey } = await import('./index.ts');
  Deno.env.set('SUPABASE_URL', 'https://db.test');
  const real = globalThis.fetch;
  globalThis.fetch = ((_: string, init: RequestInit) =>
    Promise.resolve(new Response('[]', { status: (init.headers as Record<string, string>).apikey === 'other-form' ? 200 : 401 }))) as typeof fetch;
  try {
    assertEquals(await isServiceKey('env-key', 'env-key'), true);
    assertEquals(await isServiceKey('other-form', 'env-key'), true);
    assertEquals(await isServiceKey('anon', 'env-key'), false);
    assertEquals(await isServiceKey('', 'env-key'), false);
  } finally {
    globalThis.fetch = real;
  }
});

Deno.test('resources: each market county and category is read in full, once a day', async () => {
  const { syncResources, RESOURCE_MARKETS } = await import('./index.ts');
  const stored = new Map<string, any>();
  const sync = new Map<string, any>();
  const apiAsked: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    if (url.host === 'api.test') {
      apiAsked.push(url.pathname + url.search);
      const county = url.searchParams.get('county'), category = url.searchParams.get('category');
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const total = county === 'Jackson' && category === 'utilities' ? 130 : 0;
      const data = Array.from({ length: Math.max(0, Math.min(100, total - offset)) }, (_, i) => ({ id: `u${offset + i}`, status: 'active', category }));
      return new Response(JSON.stringify({ data, meta: { total, limit: 100, offset } }));
    }
    const table = url.pathname.split('/').pop();
    const p = url.searchParams;
    const k = () => ['state_code', 'county', 'category'].map((f) => p.get(f)!.replace(/^eq\./, '')).join('|');
    if (table === 'range_resource_sync' && method === 'POST') {
      for (const r of JSON.parse(String(init.body))) {
        const key = `${r.state_code}|${r.county}|${r.category}`;
        if (!sync.has(key)) sync.set(key, { ...r, synced_at: null, attempted_at: null });
      }
      return new Response(null, { status: 201 });
    }
    if (table === 'range_resource_sync' && method === 'GET') return new Response(JSON.stringify([...sync.values()]));
    if (table === 'range_resource_sync' && method === 'PATCH') {
      Object.assign(sync.get(k()), JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }
    if (table === 'range_resources' && method === 'POST') {
      for (const r of JSON.parse(String(init.body))) stored.set(r.resource_id, r);
      return new Response(null, { status: 201 });
    }
    if (table === 'range_resources' && method === 'DELETE') return new Response(null, { status: 204 });
    throw new Error(`unexpected ${method} ${url}`);
  }) as typeof fetch;
  try {
    const env = { restUrl: 'https://db.test/rest/v1', serviceKey: 's', template: 'https://api.test/api/v1/properties?state={state}', apiHeaders: {}, budget: 500, now: () => new Date('2026-12-21T20:00:00Z') };
    const first = await syncResources(env);
    assertEquals(stored.size, 130);
    const areas = Object.values(RESOURCE_MARKETS).flat().length;
    assertEquals(first.due, sync.size);
    if (sync.size < areas * 3) throw new Error('every county x category registered');
    if (!apiAsked.some((u) => u.includes('county=Orange'))) throw new Error('Orange County resources too');
    const second = await syncResources({ ...env, now: () => new Date('2026-12-21T21:00:00Z') });
    assertEquals(second.due, 0);
  } finally {
    globalThis.fetch = real;
  }
});
