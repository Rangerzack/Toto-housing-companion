// Pilot readiness CA-2: the waitlist list tells apart missing regional data,
// a failed load, nothing on file and filters hiding everything.
import { assertEquals } from 'jsr:@std/assert@1';
import { waitlistState, WAITLIST_COMING_SOON, WAITLIST_DATA_STATES } from '../web/affordable.js';

Deno.test('Orange County gets "coming soon", never "none", even when the query returns nothing', () => {
  assertEquals(waitlistState({ state: 'CA', properties: [], matched: 0, visible: 0 }), 'coverage');
  assertEquals(waitlistState({ state: 'CA', properties: null, matched: 0, visible: 0 }), 'coverage');
  assertEquals(WAITLIST_COMING_SOON, 'Affordable-building waitlist data for Orange County is coming soon — try Programs or Rentals.');
  assertEquals(WAITLIST_DATA_STATES.includes('CA'), false);
});

Deno.test('Oregon and Minnesota: loading, error, none on file, filtered, rows', () => {
  for (const state of ['OR', 'MN']) {
    assertEquals(waitlistState({ state, properties: undefined }), 'loading');
    assertEquals(waitlistState({ state, properties: null, matched: 0, visible: 0 }), 'error');
    assertEquals(waitlistState({ state, properties: [], matched: 0, visible: 0 }), 'none');
    assertEquals(waitlistState({ state, properties: [{}], matched: 3, visible: 0 }), 'filtered');
    assertEquals(waitlistState({ state, properties: [{}], matched: 3, visible: 2 }), null);
  }
});

Deno.test('the Matches page offers working links to Programs and Rentals in the coverage state', async () => {
  const src = await Deno.readTextFile('web/matches/matches.js');
  for (const needle of ["goTab('programs'", "goTab('rentals'", 'WAITLIST_COMING_SOON', "state === 'error'"]) {
    if (!src.includes(needle)) throw new Error(`missing ${needle}`);
  }
});
