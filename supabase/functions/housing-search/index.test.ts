// Run with: deno test --allow-env supabase/functions
import { assertEquals } from 'jsr:@std/assert@1';
import { handler, resetRateLimit } from './index.ts';

const KEY = 'sb_publishable_test';
Deno.env.set('PUBLISHABLE_KEY', KEY);
Deno.env.set('HOUSING_API_URL', 'https://upstream.test/properties?state={state}&county={county}');
Deno.env.set('HOUSING_API_KEY', 'rl_live_secret');

const realFetch = globalThis.fetch;
let upstreamCalls: string[] = [];
function mockUpstream() {
  upstreamCalls = [];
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
  resetRateLimit();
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
