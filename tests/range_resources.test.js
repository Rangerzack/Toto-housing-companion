import { assertEquals } from 'jsr:@std/assert@1';
import { confidenceOf, isRelevant, leadName, resourceToProgram, resourcesAsPrograms, tidyCase } from '../web/range-resources.js';
import { evaluateProgram, hasUsableRules } from '../web/matcher.js';

const today = new Date('2026-12-21');
const full = {
  id: 'r1', name: 'Rogue Rent Help', category: 'housing-assistance', subcategory: 'Rental Assistance',
  description: 'One-time help with rent and deposits for households facing eviction.',
  eligibility_summary: 'Jackson County renters with an eviction notice and low income.',
  service_city: 'Medford', service_county: 'Jackson', service_state: 'Oregon',
  contact_phone: '(541) 555-0100', website: 'https://example.org', physical_address: '1 Main St, Medford, OR',
  hours_of_operation: 'Mon-Fri 9-5', availability_type: 'application', accepts_walkins: false,
  last_reviewed: '2026-10-10', status: 'active',
};

Deno.test('confidence follows how complete a listing is', () => {
  assertEquals(confidenceOf(full, today).level, 'High');
  const noElig = { ...full, eligibility_summary: null };
  assertEquals(confidenceOf(noElig, today).level, 'Medium');
  assertEquals(confidenceOf(noElig, today).gaps.includes('who qualifies'), true);
  const bare = { id: 'x', name: 'Somewhere', category: 'utilities' };
  assertEquals(confidenceOf(bare, today).level, 'Low');
  assertEquals(confidenceOf({ ...full, last_reviewed: '2024-01-01' }, today).level, 'Medium');
});

Deno.test('only housing-related listings come in', () => {
  assertEquals(isRelevant(full), true);
  assertEquals(isRelevant({ ...full, category: 'childcare' }), false);
  assertEquals(isRelevant({ ...full, category: 'veterans', name: 'VA Clinic', subcategory: 'Primary care', description: 'Medical care', eligibility_summary: '' }), false);
  assertEquals(isRelevant({ ...full, category: 'veterans', name: 'Vet housing', subcategory: 'Rapid rehousing' }), true);
});

Deno.test('a resource becomes a program the matcher shows as another resource, never likely', () => {
  const p = resourceToProgram({ state_code: 'OR', county: 'Jackson', raw: full }, today);
  assertEquals(p.state_code, 'OR');
  assertEquals(p.program_counties, [{ county: 'Jackson', state_code: 'OR' }]);
  assertEquals(hasUsableRules(p), false);
  assertEquals(p.verification.confidence_level, 'High');
  const verdict = evaluateProgram(p, { state: 'OR', counties: ['Jackson'], county: 'Jackson', help: ['rental'], income: 30000, householdSize: 2, circumstances: {} }, () => null, new Set());
  assertEquals(verdict.verdict, 'possible');
  assertEquals(verdict.checks[0].startsWith("From Range's resource directory, high confidence."), true);
});

Deno.test('researched programs are not duplicated, irrelevant rows are dropped', () => {
  const researched = [{ program_id: 'X', program_name: 'Something else', administrator: 'Rogue Rent Help', state_code: 'OR' }];
  const rows = [
    { state_code: 'OR', county: 'Jackson', raw: full },
    { state_code: 'OR', county: 'Jackson', raw: { ...full, id: 'r2', name: 'Other Rent Fund' } },
    { state_code: 'OR', county: 'Jackson', raw: { ...full, id: 'r3', category: 'medical' } },
  ];
  assertEquals(resourcesAsPrograms(rows, researched, today).map((p) => p.program_id), ['RANGE-API-r2']);
});

Deno.test('an agency researched under a longer administrator cell is not repeated', () => {
  assertEquals(leadName('Housing Authority of Jackson County (HAJC), HUD-funded'), 'Housing Authority of Jackson County');
  const researched = [{ state_code: 'OR', program_name: 'Housing Choice Voucher Program (Section 8)',
    administrator: 'Housing Authority of Jackson County (HAJC), a federal Public Housing Agency funded by HUD' }];
  const hajc = { ...full, id: 'h1', name: 'Housing Authority Of Jackson County', subcategory: 'HOUSING CHOICE VOUCHER PROGRAM' };
  assertEquals(resourcesAsPrograms([{ raw: hajc, state_code: 'OR', county: 'Jackson' }], researched, today).length, 0);
});

Deno.test('shouting subcategories are shown in title case', () => {
  assertEquals(tidyCase('ENERGY AND RENT ASSISTANCE FOR UPPER ROGUE COMMUNITIES'), 'Energy and Rent Assistance for Upper Rogue Communities');
  assertEquals(tidyCase('Ramp Program'), 'Ramp Program');
  const p = resourceToProgram({ ...full, subcategory: 'MINT WARMING CENTER' }, today);
  assertEquals(p.category, 'Housing assistance — Mint Warming Center');
});

Deno.test('several services from one organisation are named by service', () => {
  const a = { ...full, id: 'o1', name: 'Ohra', category: 'houseless-crisis-shelter', subcategory: 'OHRA EMERGENCY SHELTER' };
  const b = { ...full, id: 'o2', name: 'Ohra', category: 'resource-navigation', subcategory: 'JACKSON COUNTY | CONTINUUM OF CARE SCREENINGS', description: 'Access point for housing placement.' };
  const c = { ...full, id: 'o3', name: 'Solo Org', subcategory: 'RENT HELP' };
  const names = resourcesAsPrograms([a, b, c].map((raw) => ({ raw, state_code: 'OR', county: 'Jackson' })), [], today).map((p) => p.program_name);
  assertEquals(names, ['Ohra Emergency Shelter', 'Ohra: Continuum of Care Screenings', 'Solo Org']);
});

Deno.test('a passing mention of renting gear is not housing', () => {
  assertEquals(isRelevant({ id: 'd', name: "David's Chair", category: 'disability', subcategory: 'TRACK CHAIR PROGRAM', description: 'Rentals of track chairs for outdoor activities.' }), false);
});

Deno.test('phone numbers read as phone numbers', async () => {
  const { tidyPhone } = await import('../web/range-resources.js');
  assertEquals(tidyPhone('+15416312235'), '(541) 631-2235');
  assertEquals(tidyPhone('211'), '211');
  assertEquals(resourceToProgram({ ...full, contact_phone: '+15416312235' }, today).contacts.phone, '(541) 631-2235');
});
