import { assertEquals } from 'jsr:@std/assert@1';
import { nearbyCounties, rentalCounties, screenListings } from '../web/housing.js';

const cities = { medford: ['Jackson'], 'grants pass': ['Josephine'], 'coos bay': ['Coos'], eugene: ['Lane'] };
const countiesForCity = (city) => cities[city.toLowerCase()] || null;
const listing = (city) => ({ id: city, city, state: 'OR', rent: 900 });

Deno.test('a county pick searches only that county by default', () => {
  const answers = { state: 'OR', counties: ['Jackson'], income: 60000 };
  const shown = screenListings(['Medford', 'Grants Pass', 'Coos Bay', 'Eugene'].map(listing), answers, countiesForCity)
    .map((m) => m.listing.city);
  assertEquals(shown, ['Medford']);
  assertEquals(nearbyCounties('OR', ['Jackson']), ['Josephine', 'Douglas', 'Klamath', 'Coos', 'Curry']);
});

Deno.test('Include nearby searches the whole region and the south coast', () => {
  const answers = { state: 'OR', counties: ['Jackson'], income: 60000, nearby: true };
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
