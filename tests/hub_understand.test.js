// Run with: deno test tests/
// Typed answers during hub profile setup (web/hub/understand.js).
import { assertEquals, assert } from 'jsr:@std/assert@1';
import { understand, readHousehold, readHelp, readMoney, readCircumstances, readBedrooms } from '../web/hub/understand.js';
import { STATES, CITY_COUNTIES } from '../web/config.js';

const ctx = { states: STATES, cityCounties: CITY_COUNTIES };

Deno.test('places: city, county, state, and names shared by two states', () => {
  assertEquals(understand('state', 'I live in Medford', ctx).value, { state: 'OR', counties: ['Jackson'] });
  assertEquals(understand('state', 'stearns county', ctx).value, { state: 'MN', counties: ['Stearns'] });
  assertEquals(understand('state', 'Jackson and Josephine', ctx).value.counties.sort(), ['Jackson', 'Josephine']);
  const douglas = understand('state', 'Douglas County', ctx);
  assert(!douglas.ok && /Oregon or Minnesota/.test(douglas.say));
  assertEquals(understand('state', 'Douglas County, Oregon', ctx).value, { state: 'OR', counties: ['Douglas'] });
  assertEquals(understand('state', 'Minnesota', ctx).value, { state: 'MN', counties: [] });
  assertEquals(understand('state', 'Orange County', ctx).value, { state: 'CA', counties: ['Orange'] });
  assert(!understand('state', 'Texas', ctx).ok);
  // "or" the English word is not Oregon.
  assertEquals(understand('state', 'not sure or maybe', ctx).ok, false);
});

Deno.test('household size from how people say it', () => {
  assertEquals(readHousehold('just me'), 1);
  assertEquals(readHousehold('3'), 3);
  assertEquals(readHousehold('me and my wife'), 2);
  assertEquals(readHousehold('me and my two kids'), 3);
  assertEquals(readHousehold('me, my husband and our 3 kids'), 5);
  assertEquals(readHousehold('4 of us'), 4);
  assertEquals(readHousehold('five people'), 5);
});

Deno.test('needs from plain words', () => {
  assertEquals(readHelp('I need an apartment'), ['rental']);
  assertEquals(readHelp("I'm behind on rent"), ['staying']);
  assertEquals(readHelp('help with my electric bill and finding a place'), ['rental', 'utility']);
  assertEquals(readHelp('want to buy my first home'), ['buying']);
});

Deno.test('income: yearly, monthly, guessed period, not sure', () => {
  assertEquals(understand('income', '32,000 a year', ctx).value, 32000);
  assertEquals(understand('income', 'about $2,500 a month', ctx).value, 30000);
  const guessed = understand('income', '2500', ctx);
  assertEquals(guessed.value, 30000);
  assert(/monthly/.test(guessed.say));
  assertEquals(understand('income', '45k', ctx).value, 45000);
  assertEquals(understand('income', 'not sure', ctx).value, null);
  assertEquals(understand('income', 'no income right now', ctx).value, 0);
  assertEquals(readMoney('$1,200'), 1200);
});

Deno.test('rent and bedrooms in one answer', () => {
  assertEquals(understand('bedrooms', 'up to $1,200, 2 bedrooms', ctx).value, { bedrooms: '2', maxRent: 1200 });
  assertEquals(understand('bedrooms', 'a studio for under 900', ctx).value, { bedrooms: '0', maxRent: 900 });
  assertEquals(understand('bedrooms', 'no limit', ctx).value, { bedrooms: 'any', maxRent: null });
  assertEquals(readBedrooms('three bedroom'), '3');
});

Deno.test('circumstances: none, and several at once', () => {
  assertEquals(understand('circumstances', 'none', ctx).value, []);
  assertEquals(understand('circumstances', 'no', ctx).value, []);
  assertEquals(readCircumstances("I'm a veteran and we have two kids").sort(), ['children', 'veteran']);
  assertEquals(readCircumstances('got an eviction notice'), ['crisis']);
  assertEquals(readCircumstances("we're living in our car"), ['unhoused']);
  assertEquals(readCircumstances('my mom is 72 and lives with us'), ['senior']);
});

Deno.test('rent or own', () => {
  assertEquals(understand('situation', 'we rent', ctx).value, 'renting');
  assertEquals(understand('situation', 'I own my house', ctx).value, 'homeowner');
});

Deno.test('a saved home city gives the county; a town outside the state on file is still read', async () => {
  const { placeFromProfile, understand } = await import('../web/hub/understand.js');
  const { STATES, CITY_COUNTIES } = await import('../web/config.js');
  const ctx = { states: STATES, cityCounties: CITY_COUNTIES };
  const got = placeFromProfile({ state: 'OR', form_answers: { home_city: 'Medford' } }, ctx);
  if (got?.state !== 'OR' || got.counties.join() !== 'Jackson') throw new Error(JSON.stringify(got));
  if (placeFromProfile({ state: 'OR', form_answers: {} }, ctx) !== null) throw new Error('no city should give null');
  const moved = understand('county', 'Medford', { ...ctx, answers: { state: 'MN' } });
  if (!moved.ok || moved.value.state !== 'OR' || moved.value.counties[0] !== 'Jackson') throw new Error(JSON.stringify(moved));
});
