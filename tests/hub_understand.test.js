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

Deno.test('one sentence answers every open question it covers, conservatively', async () => {
  const { readEverything, understand } = await import('../web/hub/understand.js');
  const { STATES, CITY_COUNTIES } = await import('../web/config.js');
  const ctx = { states: STATES, cityCounties: CITY_COUNTIES };
  const eq = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
  const a = readEverything("I'm behind on rent, it's me and my 2 kids in Medford", ctx, 'help');
  eq(a.steps.place.counties, ['Jackson']); eq(a.steps.situation, 'renting'); eq(a.steps.household, 3); eq(a.circumstances, ['children']);
  const b = readEverything('Medford, looking for a 2 bedroom apartment under $1200', ctx, 'state');
  eq(b.steps.help, ['rental']); eq(b.steps.bedrooms, { bedrooms: '2', maxRent: 1200 });
  // "Lane" mid-sentence is a street, not Lane County; "behind on rent" alone is not a crisis.
  eq(readEverything('I live on Lane street', ctx, 'help').steps.place, undefined);
  eq(readEverything('behind on rent', ctx, 'help').circumstances, []);
  // A number is not an age unless it says so.
  eq(readEverything('I need help with rent, I am 67 and disabled', ctx, 'help').circumstances.sort(), ['disability', 'senior']);
  eq(readEverything('rent is 900, about 65 a week for gas', ctx, 'help').circumstances, []);
  // Phrasings that used to be misread.
  eq(understand('household', '2 adults 1 kid', { ...ctx, answers: {} }).value, 3);
  eq(understand('household', 'me + 2 kids', { ...ctx, answers: {} }).value, 3);
  eq(understand('household', 'me and my wife, she is a veteran, we rent', { ...ctx, answers: {} }).value, 2);
  eq(understand('income', 'I make 900 every two weeks', { ...ctx, answers: {} }).value, 23400);
  eq(understand('state', 'St Cloud', { ...ctx, answers: {} }).value.state, 'MN');
  eq(understand('state', 'Anaheim', { ...ctx, answers: {} }).value, { state: 'CA', counties: ['Orange'] });
  eq(understand('bedrooms', '2', { ...ctx, answers: {} }).value.bedrooms, '2');
  eq(understand('help', 'I am homeless', { ...ctx, answers: {} }).value, ['rental']);
});

Deno.test('the whole profile answers setup questions it already covers', async () => {
  const { inferFromProfile } = await import('../web/hub/flow.js');
  const got = inferFromProfile({ adults_count: 2, children_count: 1, current_rent: 950, benefits: ['ssdi', 'wic'], income_sources: ['va-benefits'] });
  if (got.household !== 3 || got.situation !== 'renting') throw new Error(JSON.stringify(got));
  if (got.yes.sort().join() !== 'disability,veteran') throw new Error(JSON.stringify(got)); // children_count is set, so WIC adds nothing
  const none = inferFromProfile({ household_size: 2, housing_status: 'homeowner', has_disability: false, benefits: ['ssdi'] });
  if (none.household != null || none.situation || none.yes.length) throw new Error(JSON.stringify(none));
});
