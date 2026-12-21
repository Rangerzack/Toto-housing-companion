// Run with: deno test tests/
import { assertEquals, assert } from 'jsr:@std/assert@1';
import { evaluateProgram, screenAll, VOUCHER_PREREQ_NOTE, isGuidanceOnly } from '../web/matcher.js';

const answers = {
  state: 'MN', counties: ['Stearns'], help: ['utility'], householdSize: 3,
  income: 30000, circumstances: { utilityAccount: true },
};
const lookup = (std, pct, size) => (std === 'MN-SMI' && size === 3 ? (80000 * pct) / 100 : null);
const proportional = new Set(['MN-SMI']);
const program = (id, overrides = {}) => ({
  program_id: id, program_name: id, category: 'Utility - energy assistance',
  program_counties: [{ county: 'Stearns', state_code: 'MN' }],
  eligibility: { utility_required: 'Yes' },
  income_rule: { standard_id: 'MN-SMI', tier_max_pct: 50 },
  verification: { confidence: 'High' },
  ...overrides,
});

Deno.test('a program for existing voucher holders is never likely and says why', () => {
  const r = evaluateProgram(program('FSS', {
    eligibility: { utility_required: 'Yes', income_standard: 'Must already be a current HCV participant of this PHA' },
  }), answers, lookup, proportional);
  assertEquals(r.verdict, 'possible');
  assertEquals(r.checks[0], VOUCHER_PREREQ_NOTE);
  assert(r.forVoucherHolders);
});

Deno.test('voucher-holder-only programs sort after the rest, and advice after direct help', () => {
  const { results } = screenAll([
    program('FSS', { eligibility: { utility_required: 'Yes', summary: 'Existing voucher holders can join.' } }),
    program('COUNSEL', { category: 'Utility — enrollment/education assistance' }),
    program('GRANT'),
  ], answers, lookup, proportional);
  assertEquals(results.map((r) => r.program.program_id), ['GRANT', 'COUNSEL', 'FSS']);
});

Deno.test('guidance is read from the category, not from mentions of referral', () => {
  assert(isGuidanceOnly({ category: 'Rental housing locator - not a subsidy' }));
  assert(isGuidanceOnly({ category: 'Legal aid - eviction defense' }));
  assert(!isGuidanceOnly({ category: 'Rental crisis fund - homelessness prevention' }));
});

// Pilot readiness MATCH-3: lower-relevance programs move behind a disclosure
// without being dropped or re-ordered.
import { splitByRelevance } from '../web/hub/plan.js';

Deno.test('lower-relevance resources are split out, kept, and keep their order', () => {
  const m = (id, extra = {}) => ({ program: { program_id: id }, verdict: 'possible', rulesOnFile: true, verified: true, ...extra });
  const rows = [m('RENT'), m('TAX'), m('UTIL', { verdict: 'likely' }), m('LEAD', { verified: false }), m('JOBS'), m('NORULES', { rulesOnFile: false })];
  const lineOf = new Map([['RENT', 'housing'], ['TAX', 'other'], ['UTIL', 'utility'], ['LEAD', 'housing'], ['NORULES', 'utility']]);
  const { main, others } = splitByRelevance(rows, lineOf);
  const ids = (xs) => xs.map((x) => x.program.program_id);
  if (JSON.stringify(ids(main)) !== JSON.stringify(['RENT', 'UTIL'])) throw new Error(ids(main).join());
  if (JSON.stringify(ids(others)) !== JSON.stringify(['TAX', 'LEAD', 'JOBS', 'NORULES'])) throw new Error(ids(others).join());
  if (main.length + others.length !== rows.length) throw new Error('dropped');
  if (rows.find((r) => r.program.program_id === 'TAX').verdict !== 'possible') throw new Error('verdict changed');
});
