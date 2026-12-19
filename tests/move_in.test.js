// Run with: deno test tests/
import { assertEquals } from 'jsr:@std/assert@1';
import { moveInPrograms, screenAll } from '../web/matcher.js';

const today = new Date(2026, 11, 18);
const lookup = () => 60000;
const prog = (id, category, eligibility = {}) => ({
  program_id: id, program_name: id, category, state_code: 'OR',
  program_counties: [{ county: 'Jackson', state_code: 'OR' }],
  eligibility: { eligible_tenure: 'Renters', ...eligibility }, income_rule: { standard_id: 'HUD-MFI', tier_max_pct: 50 },
  verification: { confidence: 'High' }, application_status: 'Open',
});
const market = [
  prog('RENT', 'Housing - rental assistance'),
  prog('LIHEAP', 'Utility - energy assistance', { utility_required: 'Yes' }),
  prog('SHUTOFF', 'Utility - energy assistance', { crisis_required: 'Yes - shutoff notice required' }),
  prog('City Water - delinquency and shutoff', 'Utility - water'),
];
const renter = { state: 'OR', counties: ['Jackson'], help: ['rental'], householdSize: 2, income: 28000, circumstances: {} };
const ids = (rs) => rs.map((r) => r.program.program_id);

Deno.test('a renter also sees utility help for when they move in', () => {
  const main = screenAll(market, renter, lookup, new Set(), { today }).results;
  assertEquals(ids(main), ['RENT']);
  const moveIn = moveInPrograms(market, renter, lookup, new Set(), main, { today });
  assertEquals(ids(moveIn), ['LIHEAP']);
  // The account is assumed for a new tenant, so it is not a caveat.
  assertEquals(moveIn[0].verdict, 'likely');
});

Deno.test('shutoff help shows only for someone in a crisis', () => {
  const crisis = { ...renter, circumstances: { crisis: true } };
  const main = screenAll(market, crisis, lookup, new Set(), { today }).results;
  assertEquals(ids(moveInPrograms(market, crisis, lookup, new Set(), main, { today })).sort(), ['City Water - delinquency and shutoff', 'LIHEAP', 'SHUTOFF']);
});

Deno.test('nothing extra when utility help was already asked for', () => {
  for (const help of [['rental', 'utility'], ['rental', 'staying'], ['utility'], ['buying']]) {
    assertEquals(moveInPrograms(market, { ...renter, help }, lookup, new Set(), [], { today }).length, 0);
  }
});
