// Run with: deno test tests/
import { assertEquals, assert } from 'jsr:@std/assert@1';
import { openness, benefitValue, isUrgentHelp, bundles, bestQuestions } from '../web/insights.js';
import { screenAll } from '../web/matcher.js';

const dec18 = new Date(2026, 11, 18);
const jun15 = new Date(2027, 5, 15);

// --- Openness ----------------------------------------------------------------

Deno.test('a stale "closed, reopens" status is open once the date has passed', () => {
  const eap = {
    application_status: 'CLOSED - FFY26 deadline was 2026-05-31; reopens 2026-10-01 for FFY27',
    application_window: 'Oct 1 - May 31 annually (program year ends Sep 30)',
  };
  assertEquals(openness(eap, dec18).state, 'open');
  // Before the reopening date it is closed, with the date.
  const sep = openness(eap, new Date(2026, 8, 1));
  assertEquals(sep.state, 'closed');
  assert(sep.label.includes('Oct 1'));
  // Past the reopening date but out of season: the season wins.
  const june = openness(eap, jun15);
  assertEquals(june.state, 'closed');
  assertEquals(june.reopens.getMonth(), 9);
});

Deno.test('a season that is about to end says so', () => {
  const o = openness({ application_status: 'Open', application_window: 'Oct 1 - May 31' }, new Date(2027, 4, 10));
  assertEquals(o.state, 'open');
  assert(o.label.startsWith('Closes'));
});

Deno.test('year-round programs ignore month names in their window', () => {
  const poh = { application_status: 'Open - overflow shelter operates October through April', application_window: 'Overflow sheltering Oct-April; outreach year-round' };
  assertEquals(openness(poh, jun15).state, 'open');
  const liheap = { application_status: 'Open', application_window: 'Program year Oct 1 - Sep 30; priority intake Oct-Nov' };
  assertEquals(openness(liheap, jun15).state, 'open');
});

Deno.test('closed with no reopening date stays closed, even in season', () => {
  assertEquals(openness({ application_status: 'CLOSED - funds exhausted', application_window: 'Oct 1 - May 31' }, dec18).state, 'closed');
});

Deno.test('deadlines: close ones are flagged, passed ones close the program', () => {
  const p = { application_status: 'Open - account must be opened by December 31, 2026 per program rules' };
  const soon = openness(p, dec18);
  assertEquals(soon.state, 'open');
  assert(soon.label.includes('Dec 31'));
  assertEquals(openness(p, new Date(2027, 0, 5)).state, 'closed');
});

Deno.test('unknown status asks for a call; it is never treated as closed', () => {
  assertEquals(openness({ application_status: 'UNKNOWN locally - must call parishes' }, dec18).state, 'unknown');
  assertEquals(openness({ application_status: 'Open - VERIFY current availability' }, dec18).state, 'unknown');
});

// --- Benefit size and urgency ------------------------------------------------

Deno.test('benefit value reads dollar figures and ignores percentages and prose', () => {
  assertEquals(benefitValue({ max_benefit: '$1,400 max / $200 min (FFY26)' }), 1400);
  assertEquals(benefitValue({ max_benefit: '$750 (Heating or Cooling); $1,000 (Crisis)' }), 750);
  assertEquals(benefitValue({ max_benefit: 'Varies - ECE allocated $45,000 across its three agencies' }), null);
  assertEquals(benefitValue({ max_benefit: 'Up to $150,000 (actual amount based on need)' }), 150000);
  assertEquals(benefitValue({ max_benefit: '$15 per qualifying individual per billing period', benefit_frequency: 'Monthly' }), 180);
  assertEquals(benefitValue({ max_benefit: '35% discount on the energy charge' }), null);
  assertEquals(benefitValue({ max_benefit: 'N/A - not a financial grant' }), null);
  assertEquals(benefitValue({ max_benefit: 'Assessed case by case; no published cap' }), null);
});

Deno.test('urgent help is read from the name, the window and the crisis rule', () => {
  assert(isUrgentHelp({ program_name: 'Energy Crisis Assistance (EAP Crisis Component)' }));
  assert(isUrgentHelp({ program_name: 'Emergency General Assistance (EGA)' }));
  assert(isUrgentHelp({ program_name: 'County help', application_window: 'Year-round; apply at time of crisis' }));
  assert(!isUrgentHelp({ program_name: 'Homebuyer Education' }));
  assert(!isUrgentHelp({ program_name: 'Discount', eligibility: { crisis_required: 'No - a crisis is not required' } }));
  assert(isUrgentHelp({ program_name: 'Fund', eligibility: { crisis_required: 'Yes - must have a shutoff notice' } }));
});

// --- Bundles -----------------------------------------------------------------

const EAP = { program_id: 'EAP-PH-01', program_name: 'Energy Assistance Program (EAP) - Primary Heat Grant', administrator: 'Tri-CAP (Tri-County Action Program)', state_code: 'MN' };

Deno.test('programs that come with an EAP award or the same application bundle with EAP', () => {
  const links = bundles([
    EAP,
    { program_id: 'XCEL-POWERON-07', program_name: 'PowerOn', administrator: 'Energy CENTS', state_code: 'MN', application_window: 'Year-round; requires current-season EAP award' },
    { program_id: 'EAP-CRISIS-02', program_name: 'Energy Crisis Assistance (EAP Crisis Component)', administrator: 'Tri-CAP (Tri-County Action Program)', state_code: 'MN' },
    { program_id: 'HEATSHARE-05', program_name: 'HeatShare', administrator: 'Salvation Army', state_code: 'MN' },
  ]);
  assertEquals(links.get('XCEL-POWERON-07')?.how, 'award');
  assertEquals(links.get('EAP-CRISIS-02')?.how, 'same-application');
  assertEquals(links.has('HEATSHARE-05'), false);
});

Deno.test('a bundle never crosses states or administrators', () => {
  const links = bundles([
    EAP,
    { program_id: 'OR-X', program_name: 'Oregon thing', state_code: 'OR', application_window: 'requires current-season EAP award' },
    { program_id: 'NED', program_name: 'HAJC Non-Elderly Disabled (NED) Vouchers', administrator: 'Housing Authority of Jackson County', state_code: 'OR', application_status: 'Drawn from the standard HCV waiting list' },
    { program_id: 'JHCDC', program_name: 'Housing Choice Voucher Program (Section 8) - Josephine', administrator: 'Josephine Housing and Community Development', state_code: 'OR' },
  ]);
  assertEquals(links.size, 0);
});

// --- Questions ---------------------------------------------------------------

Deno.test('questions that settle programs on their own rank first', () => {
  const qs = bestQuestions([
    { verdict: 'possible', open: ['crisis'] },
    { verdict: 'possible', open: ['crisis'] },
    { verdict: 'possible', open: ['veteran', 'crisis'] },
    { verdict: 'possible', open: ['veteran'] },
    { verdict: 'possible', open: [null, 'disability'] }, // unverified: answering can't settle it
    { verdict: 'likely', open: [] },
  ]);
  assertEquals(qs.map((q) => [q.key, q.settles, q.touches]), [['crisis', 2, 3], ['veteran', 1, 2], ['disability', 0, 1]]);
  assertEquals(qs[0].profile_field, 'in_crisis');
});

// --- Ranking through the matcher ---------------------------------------------

const answers = { state: 'MN', counties: ['Stearns'], help: ['utility'], householdSize: 3, income: 30000, circumstances: { utilityAccount: true } };
const lookup = (std, pct, size) => (std === 'MN-SMI' ? (80000 * pct) / 100 * (size / 3) : null);
const base = (id, extra = {}) => ({
  program_id: id, program_name: id, category: 'Utility - energy assistance', state_code: 'MN',
  program_counties: [{ county: 'Stearns', state_code: 'MN' }],
  eligibility: { utility_required: 'Yes' }, income_rule: { standard_id: 'MN-SMI', tier_max_pct: 50 },
  verification: { confidence: 'High' }, application_status: 'Open', ...extra,
});

Deno.test('closed programs sort after open ones; bigger help leads among equals', () => {
  const { results } = screenAll([
    base('CLOSED', { application_status: 'CLOSED - funds exhausted', max_benefit: '$5,000' }),
    base('SMALL', { max_benefit: '$200' }),
    base('BIG', { max_benefit: '$1,400' }),
    base('UNKNOWN-AMT', { max_benefit: 'Varies' }),
  ], answers, lookup, new Set(), { today: dec18 });
  assertEquals(results.map((r) => r.program.program_id), ['BIG', 'SMALL', 'UNKNOWN-AMT', 'CLOSED']);
  assertEquals(results[3].openness.state, 'closed');
});

Deno.test('in a crisis, emergency help leads', () => {
  const { results } = screenAll([
    base('DISCOUNT', { max_benefit: '$9,000' }),
    base('CRISIS', { program_name: 'Energy Crisis Assistance', max_benefit: '$600' }),
  ], { ...answers, circumstances: { utilityAccount: true, crisis: true } }, lookup, new Set(), { today: dec18 });
  assertEquals(results[0].program.program_id, 'CRISIS');
});

Deno.test('bundled programs sit right after the one they come with', () => {
  const { results } = screenAll([
    base('XCEL-POWERON-07', { program_name: 'PowerOn', application_window: 'requires current-season EAP award', max_benefit: '$9,999' }),
    base('OTHER', { max_benefit: '$500' }),
    base('EAP-PH-01', { ...EAP, category: 'Utility - energy assistance', max_benefit: '$100' }),
  ], answers, lookup, new Set(), { today: dec18 });
  const ids = results.map((r) => r.program.program_id);
  assertEquals(ids.indexOf('XCEL-POWERON-07'), ids.indexOf('EAP-PH-01') + 1);
  assertEquals(results.find((r) => r.program.program_id === 'EAP-PH-01').bundles[0].program_id, 'XCEL-POWERON-07');
});

Deno.test('income near misses say how far over and what would change it', () => {
  // Limit for 3 is $40,000; for 4 it is $53,333.
  const { results, nearMisses } = screenAll([base('EAP')], { ...answers, income: 46000 }, lookup, new Set(), { today: dec18 });
  assertEquals(results.length, 0);
  assertEquals(nearMisses.length, 1);
  assert(nearMisses[0].ways[0].includes('$6,000'));
  assert(nearMisses[0].ways.some((w) => w.includes('household of 4')));
  // Far over is not a near miss.
  assertEquals(screenAll([base('EAP')], { ...answers, income: 90000 }, lookup, new Set(), { today: dec18 }).nearMisses.length, 0);
});

Deno.test('the matcher records which answer settles each check', () => {
  const { results, questions } = screenAll([
    base('A', { eligibility: { utility_required: 'Yes', veteran_rule: 'Yes - must be a veteran' } }),
    base('B'),
  ], { ...answers, income: null }, lookup, new Set(), { today: dec18 });
  const a = results.find((r) => r.program.program_id === 'A');
  assertEquals(a.open.length, a.checks.length);
  assert(a.open.includes('veteran') && a.open.includes('income'));
  assertEquals(questions[0].key, 'income');
  assertEquals(questions[0].settles, 1); // B hinges on income alone
});
