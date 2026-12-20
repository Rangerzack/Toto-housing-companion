// What kind of help a program is, from its category. Shared by the results
// page (app.js) and the hub's plan (hub/plan.js) so both group alike.
// Classification order matters: hybrid categories (utility payment + housing
// stabilisation) count as their primary thing, checked first.
export const RESULT_SECTIONS = [
  { id: 'buy', label: 'Buying a home', test: /down payment|homebuyer|home ?ownership/i },
  { id: 'repair', label: 'Home repair', test: /home repair|rehabilitation|weatheriz/i },
  { id: 'utility', label: 'Utility bills', test: /utility|energy|heat|water|sewer|electric|gas/i },
  { id: 'housing', label: 'Housing & rent help', test: /rent|housing|shelter|homeless|stabili|eviction/i },
];

export function sectionOf(category) {
  return RESULT_SECTIONS.find((s) => s.test.test(category || ''))?.id || 'other';
}
