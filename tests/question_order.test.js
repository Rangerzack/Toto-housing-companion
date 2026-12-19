// Run with: deno test tests/
// Fewest questions: questionImpact / rankQuestions in web/matcher.js.
import { assertEquals, assert } from 'jsr:@std/assert@1';
import { questionImpact, screenAll } from '../web/matcher.js';

const today = new Date(2026, 11, 18);
const answers = { state: 'OR', counties: ['Jackson'], help: ['rental'], situation: 'renting', householdSize: 2, income: 28000, circumstances: {} };
const lookup = () => 60000;
const prog = (id, eligibility = {}, extra = {}) => ({
  program_id: id, program_name: id, category: 'Housing - rental assistance', state_code: 'OR',
  program_counties: [{ county: 'Jackson', state_code: 'OR' }],
  eligibility: { eligible_tenure: 'Renters', ...eligibility }, income_rule: { standard_id: 'HUD-MFI', tier_max_pct: 50 },
  verification: { confidence: 'High' }, application_status: 'Open', ...extra,
});

const market = [
  prog('VET-1', { veteran_rule: 'Yes - must be a veteran' }),
  prog('VET-2', { veteran_rule: 'Yes - must be a veteran' }),
  prog('KIDS', { children_rule: 'Yes - families with children' }),
  prog('ANY'),
  prog('ELSEWHERE', { disability_rule: 'Yes - disability required' }, { program_counties: [{ county: 'Lane', state_code: 'OR' }] }),
];

Deno.test('the question that settles the most programs here comes first', () => {
  const ranked = questionImpact(market, answers, lookup, new Set());
  assertEquals(ranked[0].key, 'veteran');
  assertEquals(ranked[0].settles, 2);
  assertEquals(ranked[1].key, 'children');
});

Deno.test('a question no program in this area cares about changes nothing', () => {
  const ranked = Object.fromEntries(questionImpact(market, answers, lookup, new Set()).map((q) => [q.key, q]));
  // The disability program is in another county, so asking about disability here is wasted.
  assertEquals(ranked.disability.touches, 0);
  assertEquals(ranked.firstTimeBuyer.touches, 0);
});

Deno.test('confirmed answers are not asked again', () => {
  const ranked = questionImpact(market, { ...answers, circumstances: { veteran: true } }, lookup, new Set());
  assert(!ranked.some((q) => q.key === 'veteran'));
});

Deno.test('implied answers are not asked: a utility visit already has the account', () => {
  const utility = [prog('BILL', { utility_required: 'Yes' }, { category: 'Utility - energy assistance' })];
  const asUtility = questionImpact(utility, { ...answers, help: ['utility'] }, lookup, new Set());
  assertEquals(asUtility.find((q) => q.key === 'utilityAccount').touches, 0);
  const asRenter = questionImpact(utility, { ...answers, help: ['staying'] }, lookup, new Set());
  assert(asRenter.find((q) => q.key === 'utilityAccount').touches > 0);
});

Deno.test('screenAll asks income first when it is missing, then only questions that matter', () => {
  const { questions } = screenAll(market, { ...answers, income: null }, lookup, new Set(), { today });
  assertEquals(questions[0].key, 'income');
  assertEquals(questions[1].key, 'veteran');
  assert(!questions.some((q) => q.key === 'disability' || q.key === 'firstTimeBuyer'));
});
