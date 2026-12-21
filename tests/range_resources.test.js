import { assertEquals } from 'jsr:@std/assert@1';
import { confidenceOf, isRelevant, resourceToProgram, resourcesAsPrograms } from '../web/range-resources.js';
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
