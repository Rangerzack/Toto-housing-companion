import { assertEquals, assert } from 'jsr:@std/assert@1';
import { screenAffordable, isWaitlistProgram, waitlistLabel } from '../web/affordable.js';

// 60% AMI for a household of 3 is $48,000; 80% is $64,000.
const lookup = (std, pct, size) => (std === 'HUD-MFI' && size === 3 ? 800 * pct : null);
const prop = (o = {}) => ({ property_id: 'P', state_code: 'OR', county: 'Jackson', property_name: 'Pine', income_tier_pct: 60, waitlist_status: 'unknown', ...o });
const answers = { state: 'OR', counties: ['Jackson'], householdSize: 3, income: 40000, circumstances: {} };

Deno.test('shows only properties the household income-qualifies for', () => {
  const out = screenAffordable([prop({ property_id: 'A' }), prop({ property_id: 'B', income_tier_pct: 30 })], answers, lookup);
  assertEquals(out.map((m) => m.property.property_id), ['A']);
  assertEquals(out[0].verdict, 'likely');
});

Deno.test('missing income or an unknown tier keeps the property with a note', () => {
  const noIncome = screenAffordable([prop()], { ...answers, income: null }, lookup);
  assertEquals(noIncome[0].verdict, 'possible');
  const noTier = screenAffordable([prop({ income_tier_pct: null })], answers, lookup);
  assertEquals(noTier.length, 1);
});

Deno.test('just over the limit is kept, well over is not', () => {
  assertEquals(screenAffordable([prop()], { ...answers, income: 50000 }, lookup)[0].verdict, 'possible');
  assertEquals(screenAffordable([prop()], { ...answers, income: 60000 }, lookup).length, 0);
});

Deno.test('open waitlists come first and other counties are left out', () => {
  const out = screenAffordable([
    prop({ property_id: 'closed', waitlist_status: 'closed' }),
    prop({ property_id: 'open', waitlist_status: 'open' }),
    prop({ property_id: 'far', county: 'Lane' }),
  ], answers, lookup);
  assertEquals(out.map((m) => m.property.property_id), ['open', 'closed']);
});

Deno.test('voucher programs get the waitlist note', () => {
  assert(isWaitlistProgram({ program_name: 'Housing Choice Voucher Program (Section 8)' }));
  assert(!isWaitlistProgram({ program_name: 'Energy Assistance' }));
  assertEquals(waitlistLabel('open'), 'Waitlist open');
});
