import { describeAction } from '../web/action-cards.js';

const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: ${JSON.stringify(a)}`); };

Deno.test('a private profile card lists only private answers, in plain words', () => {
  const d = describeAction({ type: 'profile', fields: { has_disability: true, is_veteran: false, household_size: 9 } });
  eq(d.rows, [['Someone in your household has a disability', 'Yes'], ['Someone in your household is a veteran', 'No']], 'rows');
  eq([d.confirm, d.private], ['Save to my profile', true], 'button');
  eq(describeAction({ type: 'profile', fields: { household_size: 9 } }), null, 'nothing private = no card');
});

Deno.test('plan cards', () => {
  eq(describeAction({ type: 'plan_add', program_id: 'A', program_name: 'ACCESS' }).confirm, 'Add to my plan', 'add');
  const d = describeAction({ type: 'plan_status', program_id: 'A', program_name: 'ACCESS', status: 'contacted', follow_up_on: '2026-12-22', note: 'call back' });
  eq(d.title, 'Update ACCESS in your plan?', 'title');
  eq(d.rows, [['Status', 'Contacted provider'], ['Follow up', 'Tue, Dec 22'], ['Note', 'call back']], 'rows');
  eq(describeAction({ type: 'delete_everything' }), null, 'unknown');
});
