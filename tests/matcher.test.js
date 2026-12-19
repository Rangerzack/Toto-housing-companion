// Run with: deno test tests/
import { assertEquals, assert } from 'jsr:@std/assert@1';
import {
  evaluateProgram, screenPrograms, hasUsableRules, NO_RULES_NOTE, UNVERIFIED_NOTE,
} from '../web/matcher.js';

const answers = {
  state: 'MN', counties: ['Stearns'], help: ['utility'], householdSize: 3,
  income: 30000, circumstances: { utilityAccount: true },
};
// 50% SMI for a household of 3 is $40,000 in this fixture.
const lookup = (std, pct, size) => (std === 'MN-SMI' && size === 3 ? (80000 * pct) / 100 : null);
const proportional = new Set(['MN-SMI']);

function program(overrides = {}) {
  return {
    program_id: 'EAP-TEST', program_name: 'Energy Assistance', category: 'Utility - energy assistance',
    program_counties: [{ county: 'Stearns', state_code: 'MN' }],
    eligibility: { utility_required: 'Yes' },
    income_rule: { standard_id: 'MN-SMI', tier_max_pct: 50 },
    verification: { confidence: 'High' },
    ...overrides,
  };
}

Deno.test('under the limit with every rule tested is likely', () => {
  const r = evaluateProgram(program(), answers, lookup, proportional);
  assertEquals(r.verdict, 'likely');
  assert(r.rulesOnFile && r.verified);
});

Deno.test('well over the limit is excluded', () => {
  const r = evaluateProgram(program(), { ...answers, income: 90000 }, lookup, proportional);
  assertEquals(r.verdict, 'excluded');
});

Deno.test('missing income is never likely', () => {
  const r = evaluateProgram(program(), { ...answers, income: null }, lookup, proportional);
  assertEquals(r.verdict, 'possible');
});

Deno.test('household beyond the published table is never likely', () => {
  const r = evaluateProgram(program(), { ...answers, householdSize: 9 }, lookup, proportional);
  assertEquals(r.verdict, 'possible');
});

Deno.test('income rule without published limits is never likely', () => {
  const r = evaluateProgram(program({ income_rule: { standard_id: 'NOPE', tier_max_pct: 50 } }),
    answers, () => null, proportional);
  assertEquals(r.verdict, 'possible');
});

Deno.test('all-empty eligibility is no usable rules, never likely', () => {
  const p = program({ income_rule: null, eligibility: { summary: 'Low-income households', age_rule: '  ' } });
  assertEquals(hasUsableRules(p), false);
  const r = evaluateProgram(p, answers, lookup, proportional);
  assertEquals(r.verdict, 'possible');
  assertEquals(r.rulesOnFile, false);
  assertEquals(r.checks[0], NO_RULES_NOTE);
});

Deno.test('no eligibility row at all is no usable rules', () => {
  const r = evaluateProgram(program({ income_rule: null, eligibility: null }), answers, lookup, proportional);
  assertEquals(r.rulesOnFile, false);
  assertEquals(r.verdict, 'possible');
});

Deno.test('"None" is a researched rule, not a missing one', () => {
  assert(hasUsableRules(program({ income_rule: null, eligibility: { age_rule: 'None' } })));
});

Deno.test('unmapped rule text is never likely', () => {
  const r = evaluateProgram(program({ eligibility: { utility_required: 'Yes', age_rule: 'see website' } }),
    answers, lookup, proportional);
  assertEquals(r.verdict, 'possible');
});

Deno.test('NOT VERIFIED programs are never likely even when rules pass', () => {
  const r = evaluateProgram(program({ verification: { confidence: 'NOT VERIFIED — Range API lead' } }),
    answers, lookup, proportional);
  assertEquals(r.verdict, 'possible');
  assertEquals(r.verified, false);
  assert(r.checks.includes(UNVERIFIED_NOTE));
});

Deno.test('location still filters untested programs', () => {
  const r = evaluateProgram(program({ eligibility: null, income_rule: null }),
    { ...answers, counties: ['Hennepin'] }, lookup, proportional);
  assertEquals(r.verdict, 'excluded');
});

Deno.test('tested programs sort ahead of untested ones', () => {
  const tested = program({ program_id: 'A', eligibility: { utility_required: 'Yes', age_rule: 'see website' } });
  const untested = program({ program_id: 'B', eligibility: null, income_rule: null });
  const ids = screenPrograms([untested, tested], answers, lookup, proportional).map((m) => m.program.program_id);
  assertEquals(ids, ['A', 'B']);
});

Deno.test('a known renter is not offered a homeowners-only program on a utility visit', () => {
  const p = program({ eligibility: { utility_required: 'Yes', eligible_tenure: 'HOMEOWNER ONLY - owner-occupied' } });
  assertEquals(evaluateProgram(p, { ...answers, situation: 'renting' }, lookup, proportional).verdict, 'excluded');
  assertEquals(evaluateProgram(p, { ...answers, situation: 'homeowner' }, lookup, proportional).verdict, 'likely');
});

Deno.test('an unknown situation or undocumented tenure still keeps the program on a utility visit', () => {
  const owners = program({ eligibility: { utility_required: 'Yes', eligible_tenure: 'HOMEOWNER ONLY' } });
  assertEquals(evaluateProgram(owners, { ...answers, situation: null }, lookup, proportional).verdict, 'likely');
  const blank = program({ eligibility: { utility_required: 'Yes', eligible_tenure: '' } });
  assertEquals(evaluateProgram(blank, { ...answers, situation: 'renting' }, lookup, proportional).verdict, 'likely');
});

Deno.test('every way the tracker words a homebuyer counts as buying', () => {
  const buyer = { ...answers, help: ['buying'], circumstances: {} };
  for (const tenure of ['Homebuyer', 'Prospective homebuyers', 'Renter becoming owner',
    'Must not currently own a home', 'Current voucher holder moving to ownership',
    'Prospective homeowner (first-time homebuyer)']) {
    const r = evaluateProgram(program({ category: 'Homeownership - down payment assistance',
      eligibility: { eligible_tenure: tenure }, income_rule: null }), buyer, lookup, proportional);
    assert(r.verdict !== 'excluded', `${tenure} was excluded`);
  }
  // An owners-only program still does not reach a buyer.
  const owner = evaluateProgram(program({ category: 'Home repair - deferred loan',
    eligibility: { eligible_tenure: 'HOMEOWNER - existing owner-occupants' }, income_rule: null }),
  buyer, lookup, proportional);
  assertEquals(owner.verdict, 'excluded');
});
