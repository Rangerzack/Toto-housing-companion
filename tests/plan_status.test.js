import { normalizePlan, readPlan, writePlan, trackingFor, setTracking, trackingFromRow, followUpLabel, STATUSES } from '../web/hub/plan.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); };

Deno.test('the nine statuses from the brief, in order', () => {
  eq(STATUSES.map((s) => s.label), ['Saved', 'Not started', 'Preparing documents', 'Contacted provider', 'Application submitted', 'On waitlist', 'Follow-up needed', 'Approved', 'Not approved'], 'labels');
});

Deno.test('defaults: programs not started, rentals saved, applied reads as submitted', () => {
  const plan = normalizePlan(null);
  eq(trackingFor(plan, { kind: 'program', id: 'A' }).status, 'not_started', 'program');
  eq(trackingFor(plan, { kind: 'listing', id: '9' }).status, 'saved', 'listing');
  eq(trackingFor(plan, { kind: 'program', id: 'A' }, { applied: true }).status, 'submitted', 'applied');
});

Deno.test('status, note, contact and follow-up survive a round trip; junk is dropped', () => {
  const store = mem();
  const plan = normalizePlan(null);
  const ref = { kind: 'program', id: 'A' };
  setTracking(plan, ref, { status: 'contacted', note: '  Spoke to intake  ', contact: 'Maria', followUp: '2026-12-28' });
  setTracking(plan, ref, { status: 'bogus', followUp: 'next week' });
  writePlan(plan, store);
  const back = readPlan(store);
  eq(trackingFor(back, ref), { status: 'contacted', note: 'Spoke to intake', contact: 'Maria', followUp: '2026-12-28' }, 'round trip');
});

Deno.test('clearing everything removes the record', () => {
  const plan = normalizePlan({ track: { 'program:A': { note: 'x' } } });
  setTracking(plan, { kind: 'program', id: 'A' }, { note: '' });
  eq(plan.track, {}, 'cleared');
});

Deno.test('a saved row maps to tracking', () => {
  eq(trackingFromRow({ status: 'waitlist', note: null, contact: 'Front desk', follow_up_on: '2027-01-05' }), { status: 'waitlist', contact: 'Front desk', followUp: '2027-01-05' }, 'row');
  eq(trackingFromRow({}), {}, 'old row without columns');
});

Deno.test('follow-up wording', () => {
  const today = new Date(2026, 11, 20);
  eq(followUpLabel('2026-12-20', today), { text: 'Follow up today', due: true }, 'today');
  eq(followUpLabel('2026-12-28', today), { text: 'Follow up Dec 28', due: false }, 'later');
  eq(followUpLabel('2026-12-02', today), { text: 'Follow-up was Dec 2', due: true }, 'past');
  eq(followUpLabel('', today), null, 'none');
});
