import { assertEquals } from 'jsr:@std/assert@1';
import { areaCities, fetchAreaListings, fetchListings, nearbyCounties, rentalCounties, screenListings } from '../web/housing.js';
import { CITY_COUNTIES } from '../web/config.js';

const cities = { medford: ['Jackson'], 'grants pass': ['Josephine'], 'coos bay': ['Coos'], eugene: ['Lane'] };
const countiesForCity = (city) => cities[city.toLowerCase()] || null;
const listing = (city) => ({ id: city, city, state: 'OR', rent: 900 });

Deno.test('turning nearby off searches only the picked county', () => {
  const answers = { state: 'OR', counties: ['Jackson'], income: 60000, nearby: false };
  const shown = screenListings(['Medford', 'Grants Pass', 'Coos Bay', 'Eugene'].map(listing), answers, countiesForCity)
    .map((m) => m.listing.city);
  assertEquals(shown, ['Medford']);
  assertEquals(nearbyCounties('OR', ['Jackson']), ['Josephine', 'Douglas', 'Coos', 'Curry']);
});

Deno.test("a pick in Annum's Oregon market searches all five counties by default", () => {
  const answers = { state: 'OR', counties: ['Jackson'], income: 60000 };
  const shown = screenListings(['Medford', 'Grants Pass', 'Coos Bay', 'Eugene'].map(listing), answers, countiesForCity)
    .map((m) => m.listing.city);
  assertEquals(shown, ['Medford', 'Grants Pass', 'Coos Bay']);
});

Deno.test('counties outside a region are searched alone', () => {
  assertEquals(rentalCounties('OR', ['Lane']), ['Lane']);
  assertEquals(rentalCounties('MN', ['Stearns']), ['Stearns']);
  assertEquals(rentalCounties('OR', ['Lane'], { nearby: true }), ['Lane']);
  assertEquals(nearbyCounties('OR', ['Lane']), []);
});

Deno.test('listings we can place in the area lead; unplaced cities follow, never hidden', () => {
  const answers = { state: 'OR', counties: ['Jackson'], income: 60000 };
  const rows = [
    { id: 'a', city: 'Gaylord', state: 'OR', rent: 500 },
    { id: 'b', city: 'Medford', state: 'OR', rent: 900 },
  ];
  const shown = screenListings(rows, answers, countiesForCity);
  assertEquals(shown.map((m) => m.listing.city), ['Medford', 'Gaylord']);
  assertEquals(shown.map((m) => m.placed), [true, null]);
});

Deno.test('a placeholder rent ($1) sorts after real rents and claims no budget fit', () => {
  const answers = { state: 'OR', counties: ['Jackson'], income: 60000 };
  const rows = [
    { id: 'a', city: 'Medford', state: 'OR', rent: 1 },
    { id: 'b', city: 'Medford', state: 'OR', rent: 900 },
  ];
  const shown = screenListings(rows, answers, countiesForCity);
  assertEquals(shown.map((m) => m.listing.rent), [900, 1]);
  assertEquals(shown[1].rentSuspect, true);
  assertEquals(shown[1].affordable, null);
});

// The listings API has no county filter, so the search names its cities.

Deno.test('asks the API for every mapped city in the county, spelled as the API spells it', () => {
  const cities = areaCities('OR', ['Jackson'], CITY_COUNTIES);
  for (const c of ['Medford', 'Ashland', 'Central Point', 'White City']) {
    if (!cities.includes(c)) throw new Error(`missing ${c}: ${cities}`);
  }
  if (cities.includes('Grants Pass')) throw new Error('nearby county without nearby');
  if (!areaCities('OR', ['Jackson'], CITY_COUNTIES, { nearby: true }).includes('Grants Pass')) throw new Error('nearby');
  if (!areaCities('MN', ['Stearns'], CITY_COUNTIES).includes('St. Cloud')) throw new Error('St. Cloud');
  if (!areaCities('OR', ['Josephine'], CITY_COUNTIES).includes("O'Brien")) throw new Error("O'Brien");
  if (areaCities('CA', ['Orange'], CITY_COUNTIES).length !== 0) throw new Error('unmapped state falls back to statewide');
});

Deno.test('fetchListings sends the cities to the search function', async () => {
  const real = globalThis.fetch;
  let seen = '';
  globalThis.fetch = (url) => { seen = String(url); return Promise.resolve(new Response('{"data":[]}')); };
  try {
    await fetchListings({ url: 'https://fn.test/housing-search?state={state}&county={county}', state: 'OR', county: 'Jackson', cities: ['Medford', 'Central Point'] });
  } finally {
    globalThis.fetch = real;
  }
  if (seen !== 'https://fn.test/housing-search?state=OR&county=Jackson&cities=Medford%2CCentral%20Point') throw new Error(seen);
});

Deno.test("the person's own county is asked for first, then the rest of the market", () => {
  const cities = areaCities('OR', ['Josephine'], CITY_COUNTIES, { nearby: true });
  if (cities[0] !== 'Grants Pass') throw new Error(cities.slice(0, 3).join());
  if (cities.indexOf('Medford') < cities.indexOf("O'Brien")) throw new Error('order');
  if (cities.includes('Klamath Falls')) throw new Error('Klamath is not in the market');
});

Deno.test('reads synced cities from the stored copy and only the rest live', async () => {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = (input) => {
    const url = decodeURIComponent(String(input));
    asked.push(url);
    if (url.includes('/rental_sync_cities')) return Promise.resolve(new Response(JSON.stringify([{ city: 'Medford' }])));
    if (url.includes('/rental_listings')) {
      return Promise.resolve(new Response(JSON.stringify([{ raw: { id: 1, property_name: 'A', city: 'Medford', state: 'OR', price: 900 } }])));
    }
    return Promise.resolve(new Response(JSON.stringify({ data: [{ id: 2, property_name: 'B', city: 'Ashland', state: 'OR', price: 950 }] })));
  };
  try {
    const rows = await fetchAreaListings({ restUrl: 'https://db.test/rest/v1', url: 'https://fn.test/hs?state={state}&county={county}', state: 'OR', county: 'Jackson', cities: ['Medford', 'Ashland'] });
    assertEquals(rows.map((r) => r.city).sort(), ['Ashland', 'Medford']);
    const live = asked.find((u) => u.startsWith('https://fn.test'));
    assertEquals(live.endsWith('cities=Ashland'), true);
  } finally {
    globalThis.fetch = real;
  }
});

Deno.test('a missing stored table falls back to the live search for every city', async () => {
  const real = globalThis.fetch;
  let live = '';
  globalThis.fetch = (input) => {
    const url = decodeURIComponent(String(input));
    if (url.includes('/rest/v1/')) return Promise.resolve(new Response('{}', { status: 404 }));
    live = url;
    return Promise.resolve(new Response('{"data":[]}'));
  };
  try {
    await fetchAreaListings({ restUrl: 'https://db.test/rest/v1', url: 'https://fn.test/hs?state={state}&county={county}', state: 'OR', county: 'Jackson', cities: ['Medford', 'Ashland'] });
    assertEquals(live.endsWith('cities=Medford,Ashland'), true);
  } finally {
    globalThis.fetch = real;
  }
});
