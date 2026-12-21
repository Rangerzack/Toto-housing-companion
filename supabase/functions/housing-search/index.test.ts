// Run with: deno test --allow-env supabase/functions
import { assertEquals } from 'jsr:@std/assert@1';
import { handler, resetPageCache, resetRateLimit, setRetryBase } from './index.ts';
setRetryBase(1);

const KEY = 'sb_publishable_test';
Deno.env.set('PUBLISHABLE_KEY', KEY);
Deno.env.set('HOUSING_API_URL', 'https://upstream.test/properties?state={state}&county={county}');
Deno.env.set('HOUSING_API_KEY', 'rl_live_secret');

const realFetch = globalThis.fetch;
let upstreamCalls: string[] = [];
function mockUpstream() {
  upstreamCalls = [];
  resetPageCache();
  globalThis.fetch = ((input: string | URL | Request) => {
    upstreamCalls.push(String(input));
    return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
  }) as typeof fetch;
}

function req(query: string, headers: Record<string, string> = {}) {
  return new Request(`https://fn.test/housing-search?${query}`, {
    headers: { apikey: KEY, Origin: 'https://rangerzack.github.io', ...headers },
  });
}

Deno.test('serves an anonymous screener request with the publishable key', async () => {
  resetRateLimit(); mockUpstream();
  const res = await handler(req('state=MN&county=Stearns'));
  assertEquals(res.status, 200);
  assertEquals(upstreamCalls, ['https://upstream.test/properties?state=MN&county=Stearns']);
  globalThis.fetch = realFetch;
});

Deno.test('refuses a request without the publishable key', async () => {
  resetRateLimit(); mockUpstream();
  const res = await handler(req('state=MN&county=Stearns', { apikey: '' }));
  assertEquals(res.status, 401);
  assertEquals(upstreamCalls.length, 0);
  globalThis.fetch = realFetch;
});

Deno.test('refuses states Toto does not serve', async () => {
  resetRateLimit(); mockUpstream();
  const res = await handler(req('state=TX&county=Harris'));
  assertEquals(res.status, 400);
  assertEquals(upstreamCalls.length, 0);
  globalThis.fetch = realFetch;
});

Deno.test('refuses other websites', async () => {
  resetRateLimit(); mockUpstream();
  const res = await handler(req('state=MN&county=Stearns', { Origin: 'https://evil.example' }));
  assertEquals(res.status, 403);
  assertEquals(upstreamCalls.length, 0);
  globalThis.fetch = realFetch;
});

Deno.test('refuses injected county text', async () => {
  resetRateLimit(); mockUpstream();
  const res = await handler(req('state=MN&county=' + encodeURIComponent('x&limit=100000')));
  assertEquals(res.status, 400);
  globalThis.fetch = realFetch;
});

Deno.test('rate-limits a caller past 20 searches a minute', async () => {
  resetRateLimit(); mockUpstream();
  let last = 0;
  for (let i = 0; i < 21; i++) {
    last = (await handler(req('state=MN&county=Stearns', { 'x-forwarded-for': '1.2.3.4' }))).status;
  }
  assertEquals(last, 429);
  globalThis.fetch = realFetch;
});

Deno.test('forwards valid narrowing params and drops malformed ones', async () => {
  resetRateLimit(); mockUpstream();
  await handler(req('state=OR&county=Jackson&city=Medford&zip_code=97501&lat=42.33&lng=-122.87&radius=60&evil=1'));
  assertEquals(upstreamCalls[0],
    'https://upstream.test/properties?state=OR&county=Jackson&city=Medford&zip_code=97501&lat=42.33&lng=-122.87&radius=60');
  await handler(req('state=OR&county=Jackson&city=' + encodeURIComponent('x&limit=9') + '&zip_code=9750'));
  assertEquals(upstreamCalls[1], 'https://upstream.test/properties?state=OR&county=Jackson');
  globalThis.fetch = realFetch;
});

Deno.test('reads every page up to 500 rows', async () => {
  resetRateLimit(); resetPageCache();
  upstreamCalls = [];
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = String(input);
    upstreamCalls.push(url);
    const offset = Number(new URL(url).searchParams.get('offset') ?? 0);
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: offset + i }));
    return Promise.resolve(new Response(JSON.stringify({ data: rows, meta: { total: 9000, limit: 20, offset } })));
  }) as typeof fetch;
  const res = await handler(req('state=OR&county=Jackson'));
  const body = await res.json();
  assertEquals(body.data.length, 500);
  assertEquals(upstreamCalls.length, 25);
  globalThis.fetch = realFetch;
});

// A paged fake API: `sizes` gives each city's listing count; 20 rows a page.
function pagedUpstream(sizes: Record<string, number>, fail: (url: string, n: number) => number | null = () => null) {
  upstreamCalls = [];
  resetPageCache();
  const tries = new Map<string, number>();
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = String(input);
    upstreamCalls.push(url);
    const n = (tries.get(url) ?? 0) + 1;
    tries.set(url, n);
    const status = fail(url, n);
    if (status) return Promise.resolve(new Response('{"error":"slow down"}', { status }));
    const params = new URL(url).searchParams;
    const city = params.get('city') ?? '';
    const offset = Number(params.get('offset') ?? 0);
    const total = sizes[city] ?? 0;
    const rows = Array.from({ length: Math.max(0, Math.min(20, total - offset)) }, (_, i) => ({ id: `${city}-${offset + i}`, city }));
    return Promise.resolve(new Response(JSON.stringify({ data: rows, meta: { total, limit: 20, offset } })));
  }) as typeof fetch;
}

Deno.test('reads every listing in each named city, not a statewide sample', async () => {
  resetRateLimit();
  pagedUpstream({ Medford: 371, Ashland: 151, 'Central Point': 50 });
  const res = await handler(req('state=OR&county=Jackson&cities=' + encodeURIComponent('Medford,Ashland,Central Point,Prospect')));
  const body = await res.json();
  assertEquals(res.status, 200);
  assertEquals(body.data.length, 572);
  assertEquals(body.meta.total, 572);
  assertEquals(body.meta.partial, false);
  assertEquals(upstreamCalls.every((u) => u.startsWith('https://upstream.test/properties?state=OR&county=Jackson&city=')), true);
  globalThis.fetch = realFetch;
});

Deno.test('drops malformed city names and merges duplicates', async () => {
  resetRateLimit();
  pagedUpstream({ Medford: 5 });
  const res = await handler(req('state=OR&county=Jackson&cities=' + encodeURIComponent('Medford,Medford,x&limit=9,<b>')));
  const body = await res.json();
  assertEquals(body.data.length, 5);
  assertEquals(upstreamCalls.length, 1);
  globalThis.fetch = realFetch;
});

Deno.test('retries a page the API throttles instead of dropping it', async () => {
  resetRateLimit();
  pagedUpstream({ Medford: 60 }, (url, n) => (url.includes('offset=20') && n === 1 ? 429 : null));
  const body = await (await handler(req('state=OR&county=Jackson&cities=Medford'))).json();
  assertEquals(body.data.length, 60);
  assertEquals(body.meta.partial, false);
  globalThis.fetch = realFetch;
});

Deno.test('says so when a page never comes back', async () => {
  resetRateLimit();
  pagedUpstream({ Medford: 60 }, (url) => (url.includes('offset=40') ? 503 : null));
  const body = await (await handler(req('state=OR&county=Jackson&cities=Medford'))).json();
  assertEquals(body.data.length, 40);
  assertEquals(body.meta.partial, true);
  globalThis.fetch = realFetch;
});

Deno.test('passes the API error on when every city fails', async () => {
  resetRateLimit();
  pagedUpstream({}, () => 401);
  const res = await handler(req('state=OR&county=Jackson&cities=Medford,Ashland'));
  assertEquals(res.status, 401);
  await res.body?.cancel();
  globalThis.fetch = realFetch;
});

Deno.test('does not hold the search when the API says retry in a minute', async () => {
  resetRateLimit();
  pagedUpstream({ Medford: 60 }, (url) => (url.includes('offset=40') ? 429 : null));
  const real = globalThis.fetch;
  const wrapped = ((input: string | URL | Request) =>
    real(input).then((r) => (r.status === 429 ? new Response(r.body, { status: 429, headers: { 'Retry-After': '60' } }) : r))) as typeof fetch;
  globalThis.fetch = wrapped;
  const before = upstreamCalls.length;
  const body = await (await handler(req('state=OR&county=Jackson&cities=Medford'))).json();
  assertEquals(body.data.length, 40);
  assertEquals(body.meta.partial, true);
  assertEquals(upstreamCalls.length - before, 3);
  globalThis.fetch = realFetch;
});
