import { assertEquals } from 'jsr:@std/assert@1';
import { rentalCounties, screenListings } from '../web/housing.js';

const cities = { medford: ['Jackson'], 'grants pass': ['Josephine'], 'coos bay': ['Coos'], eugene: ['Lane'] };
const countiesForCity = (city) => cities[city.toLowerCase()] || null;
const listing = (city) => ({ id: city, city, state: 'OR', rent: 900 });

Deno.test('a southern Oregon pick searches the whole region and the south coast', () => {
  const answers = { state: 'OR', counties: ['Jackson'], income: 60000 };
  const shown = screenListings(['Medford', 'Grants Pass', 'Coos Bay', 'Eugene'].map(listing), answers, countiesForCity)
    .map((m) => m.listing.city);
  assertEquals(shown, ['Medford', 'Grants Pass', 'Coos Bay']);
});

Deno.test('counties outside a region are searched alone', () => {
  assertEquals(rentalCounties('OR', ['Lane']), ['Lane']);
  assertEquals(rentalCounties('MN', ['Stearns']), ['Stearns']);
});
