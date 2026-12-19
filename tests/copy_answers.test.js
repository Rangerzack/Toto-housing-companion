// Run with: deno test tests/
import { assertEquals, assert } from 'jsr:@std/assert@1';
import { copyGroups, copyAllText, appliedLabel } from '../web/copy-answers.js';

const sam = {
  first_name: 'Sam', last_name: 'Testcase', phone: '(541) 555-0142', state: 'OR',
  preferred_counties: ['Jackson'], household_size: 2, adults_count: 2, children_count: 0,
  annual_income: 28000, current_rent: 1150, is_veteran: true, has_disability: false,
  form_answers: { home_street: '100 Test Ave', home_city: 'Medford', home_zip: '97501',
    landlord_name: 'Test Property Co.', landlord_phone: '(541) 555-0199', housing_years: '2' },
};

const flat = (groups) => Object.fromEntries(groups.flatMap((g) => g.rows.map((r) => [r.key, r.value])));

Deno.test('a full profile becomes grouped, copyable answers', () => {
  const groups = copyGroups(sam, 'sam@example.com');
  assertEquals(groups.map((g) => g.title), ['About you', 'Address', 'Household and money', 'Landlord']);
  const v = flat(groups);
  assertEquals(v.full_name, 'Sam Testcase');
  assertEquals(v.email, 'sam@example.com');
  assertEquals(v.home_city, 'Medford, OR');
  assertEquals(v.income_year, '$28,000');
  assertEquals(v.income_month, '$2,333');
  assertEquals(v.rent, '$1,150');
  assertEquals(v.veteran, 'Yes');
  assertEquals(v.time_here, '2 years');
  assertEquals(v.landlord_phone, '(541) 555-0199');
});

Deno.test('only answers that exist are listed, and empty groups drop', () => {
  const groups = copyGroups({ household_size: 3, state: 'MN' });
  assertEquals(groups.map((g) => g.title), ['Household and money']);
  assertEquals(flat(groups), { household_size: '3' });
  assertEquals(copyGroups(null), []);
});

Deno.test('sensitive circumstances are never offered for copying', () => {
  const v = flat(copyGroups({ ...sam, has_disability: true, in_crisis: true }));
  assert(!Object.values(v).some((x) => /disab|crisis/i.test(x)));
  assert(!('disability' in v) && !('crisis' in v));
});

Deno.test('mailing address shows only when one was given', () => {
  assert(!('mailing_city' in flat(copyGroups({ ...sam, form_answers: { mailing_city: 'X' } }))));
  const v = flat(copyGroups({ ...sam, form_answers: { mailing_street: 'PO Box 9', mailing_city: 'Medford', mailing_state: 'OR' } }));
  assertEquals(v.mailing_city, 'Medford, OR');
});

Deno.test('copy all is labelled plain text', () => {
  const text = copyAllText(copyGroups({ first_name: 'Sam', household_size: 2 }));
  assertEquals(text, 'About you\nFirst name: Sam\n\nHousehold and money\nPeople in household: 2');
});

Deno.test('the applied note reads as a short date', () => {
  assertEquals(appliedLabel('2026-12-18T20:00:00Z'), 'Applied Dec 18 ✓');
  assertEquals(appliedLabel('not a date'), 'Applied ✓');
});
