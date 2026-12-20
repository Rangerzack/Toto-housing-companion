import { planLines, currentLine, lineCount } from '../web/hub/plan.js';

const m = (name, category, verdict = 'possible') => ({ program: { program_name: name, category }, verdict });
const answers = (o) => ({ help: [], circumstances: {}, situation: null, maxRent: null, ...o });

Deno.test('one line per need, rentals after housing, the rest in Other help, nothing lost', () => {
  const list = [m('A', 'Rental assistance', 'likely'), m('B', 'Energy assistance', 'likely'), m('C', 'Legal aid'), m('D', 'Rent deposit'), m('E', 'Utility discount')];
  const lines = planLines(list, answers({ help: ['rental', 'utility'], maxRent: 1200 }));
  const ids = lines.map((l) => l.id);
  if (ids.join() !== 'housing,rentals,utility,other') throw new Error(ids.join());
  if (lines[1].label !== 'Rentals under $1,200') throw new Error(lines[1].label);
  const all = lines.flatMap((l) => l.items.map((x) => x.program.program_name)).sort().join('');
  if (all !== 'ABCDE') throw new Error(all);
  if (lineCount(lines[0]) !== '1 strong match' || lineCount(lines[3]) !== '1 to check') throw new Error('counts');
});

Deno.test('the need with the strongest first match leads, unless someone is in a crisis', () => {
  const list = [m('B', 'Energy assistance', 'likely'), m('A', 'Rental assistance')];
  if (planLines(list, answers({ help: ['staying'] }))[0].id !== 'utility') throw new Error('best first');
  if (planLines(list, answers({ help: ['staying'], circumstances: { crisis: true } }))[0].id !== 'housing') throw new Error('crisis first');
});

Deno.test('the walk moves to the next need once one is chosen or skipped', () => {
  const lines = [{ id: 'housing' }, { id: 'utility' }, { id: 'other' }];
  if (currentLine(lines, {}, new Set()).id !== 'housing') throw new Error('1');
  if (currentLine(lines, { housing: { id: 1 } }, new Set(['utility'])).id !== 'other') throw new Error('2');
  if (currentLine(lines, { housing: 1, utility: 1 }, new Set(['other'])) !== null) throw new Error('3');
});
