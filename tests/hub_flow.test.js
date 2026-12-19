// Run with: deno test tests/
// The Toto hub's scripted profile setup (web/hub/flow.js).
import { assertEquals, assert } from 'jsr:@std/assert@1';
import { blankAnswers, nextStep, applyAnswer, progress, stepsFor, circumstanceOptions, parseMoney, STEPS } from '../web/hub/flow.js';

const states = [
  { code: 'OR', label: 'Oregon', statewideAreaId: 'OR', counties: [{ name: 'Jackson', areaId: 'OR-JACKSON' }, { name: 'Josephine', areaId: 'OR-JOSEPHINE' }] },
  { code: 'MN', label: 'Minnesota', statewideAreaId: 'MN', counties: [{ name: 'Stearns', areaId: 'MN-STEARNS' }] },
];
const ctx = { states };

Deno.test('asks the screener questions in order and only the ones that apply', () => {
  const a = blankAnswers();
  const done = new Set();
  const order = [];
  const answer = (id, v) => { applyAnswer(a, id, v, ctx); done.add(id); };
  for (let s = nextStep(a, done); s; s = nextStep(a, done)) {
    order.push(s.id);
    if (s.id === 'state') answer('state', 'OR');
    else if (s.id === 'county') answer('county', ['Jackson']);
    else if (s.id === 'help') answer('help', ['utility']);
    else answer(s.id, s.id === 'circumstances' ? [] : s.id === 'income' ? 30000 : '2');
  }
  // Utility help only: no rent-or-own question and no rental question.
  assertEquals(order, ['state', 'county', 'help', 'household', 'income', 'circumstances']);
  assertEquals(a.areaIds, ['OR-JACKSON']);
  assertEquals(progress(a, done), [6, 6]);
});

Deno.test('rental and staying needs add their own questions; dropping them clears the answers', () => {
  const a = blankAnswers();
  applyAnswer(a, 'help', ['rental', 'staying'], ctx);
  assertEquals(stepsFor(a).map((s) => s.id), ['state', 'county', 'help', 'situation', 'bedrooms', 'household', 'income', 'circumstances']);
  applyAnswer(a, 'bedrooms', { bedrooms: '2', maxRent: 1200 }, ctx);
  applyAnswer(a, 'situation', 'renting', ctx);
  applyAnswer(a, 'help', ['utility'], ctx);
  assertEquals([a.bedrooms, a.maxRent, a.situation], [null, null, null]);
});

Deno.test('changing state clears counties', () => {
  const a = blankAnswers();
  applyAnswer(a, 'state', 'OR', ctx);
  applyAnswer(a, 'county', ['Jackson', 'Josephine'], ctx);
  assertEquals(STEPS.find((s) => s.id === 'county').label(a, ctx), 'Jackson and Josephine counties');
  applyAnswer(a, 'state', 'MN', ctx);
  assertEquals(a.counties, []);
  assertEquals(a.statewideAreaId, 'MN');
});

Deno.test('crisis and unhoused are always offered first; boxes that change nothing are hidden', () => {
  const a = blankAnswers();
  const impact = [{ key: 'veteran', touches: 3 }, { key: 'senior', touches: 0 }, { key: 'children', touches: 1 }];
  const keys = circumstanceOptions(a, impact).map(([k]) => k);
  assertEquals(keys.slice(0, 2), ['crisis', 'unhoused']);
  assert(!keys.includes('senior'));
  assert(keys.indexOf('veteran') < keys.indexOf('children'));
  assert(!keys.includes('firstTimeBuyer'), 'first-time buyer only for buyers');
});

Deno.test('a ticked box stays visible even if it changes nothing', () => {
  const a = blankAnswers();
  a.circumstances.senior = true;
  assert(circumstanceOptions(a, [{ key: 'senior', touches: 0 }]).some(([k]) => k === 'senior'));
});

Deno.test('parses typed money', () => {
  assertEquals(parseMoney('32,000'), 32000);
  assertEquals(parseMoney('$2,900'), 2900);
  assertEquals(parseMoney('32k'), 32000);
  assertEquals(parseMoney(''), null);
  assertEquals(parseMoney('abc'), null);
});

Deno.test('a saved "no" counts as known, a blank does not', async () => {
  const { knownCircumstances } = await import('../web/hub/flow.js');
  const known = knownCircumstances({ is_veteran: false, has_disability: null, age_range: '25-54', housing_status: 'renting' });
  assert(known.has('veteran'));
  assert(!known.has('disability'));
  assert(known.has('senior'));
  assert(known.has('unhoused'));
  assert(!known.has('crisis'));
});
