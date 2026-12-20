// Phase 1 trust fixes: phone links, raw timestamps, research notes, crisis lines.
import { assertEquals } from 'jsr:@std/assert@1';
import { phoneLink, pickCrisisLine } from '../web/crisis.js';
import { humanizeAvailability } from '../web/housing.js';
import { plainProgramText } from '../web/plain-text.js';

Deno.test('a contact cell with several numbers links only the first', () => {
  assertEquals(phoneLink('541-779-4357; 541-779-2393 (fax 541-779-2393)'), { display: '541-779-4357', href: 'tel:+15417794357' });
  assertEquals(phoneLink('1 (800) 555-0100 ext 4'), { display: '1 (800) 555-0100', href: 'tel:+18005550100' });
  assertEquals(phoneLink('Not published; use the website'), null);
  assertEquals(phoneLink(null), null);
});

Deno.test('raw Unix timestamps become a readable date', () => {
  const now = new Date('2026-12-20T00:00:00Z');
  assertEquals(humanizeAvailability(1797811200000, now), 'Available Dec 21');
  assertEquals(humanizeAvailability('1797811200', now), 'Available Dec 21');
  assertEquals(humanizeAvailability(1830297600000, now), 'Available Jan 1, 2028');
  assertEquals(humanizeAvailability(1700000000000, now), 'Available now');
});

Deno.test('research notes read as plain words with a next step', () => {
  assertEquals(plainProgramText('CONFLICT unresolved.'), 'Confirm the details with the program.');
  assertEquals(plainProgramText('Up to $500. CONFLICT recorded.'), 'Up to $500. Confirm with the program.');
  assertEquals(
    plainProgramText('CONFLICT: $250 credit (flyer) vs amount unstated (site).'),
    'Sources differ: $250 credit (flyer) vs amount unstated (site). Confirm with the program.',
  );
  assertEquals(plainProgramText('Up to $900 per year, read by research agent from flyer.'), 'Up to $900 per year. Confirm with the program.');
  assertEquals(plainProgramText('Up to $900 per year.'), 'Up to $900 per year.');
});

Deno.test('a specialised crisis line leads only for someone who said crisis or unhoused', () => {
  const dv = { program: { program_name: 'DV Hotline', contacts: { phone: '541-779-4357', intake_hours: '24/7' }, eligibility: { crisis_required: 'Fleeing domestic violence' } } };
  assertEquals(pickCrisisLine([dv], { circumstances: {} }), null);
  assertEquals(pickCrisisLine([dv], { circumstances: { crisis: true } }), dv);
  assertEquals(pickCrisisLine([dv], { circumstances: { unhoused: true } }), dv);
});
