// The hub's results as a plan built one need at a time (zack, 2026-12-20:
// results were "overwhelming"; he chose "best step, then one line per need"
// and "it should work on all needs 1 at a time, building a plan"). DOM-free.
//
// planLines(matches, answers) -> [{ id, label, items, strong }] in the order
// Toto walks them. Each need the person asked about is one line; rentals are
// a line of their own (filled in by the hub); everything else shares one
// "Other help" line at the end. Nothing is dropped: every match is in
// exactly one line, in the matcher's own order.
import { sectionOf } from '../result-sections.js?v=__BUILD__';

const money = (n) => `$${new Intl.NumberFormat('en-US').format(Math.round(n))}`;

const NEEDS = [
  { id: 'housing', label: (a) => (a.help.includes('staying') && !a.help.includes('rental') ? 'Paying rent and staying housed' : 'Rent and housing help'), wanted: (a) => a.help.includes('rental') || a.help.includes('staying') || a.circumstances?.unhoused },
  { id: 'utility', label: () => 'Utility bills', wanted: (a) => a.help.includes('utility') || a.help.includes('staying') },
  { id: 'repair', label: () => 'Home repair', wanted: (a) => a.help.includes('staying') && a.situation === 'homeowner' },
  { id: 'buy', label: () => 'Buying a home', wanted: (a) => a.help.includes('buying') },
];

export function planLines(matches, answers) {
  const list = matches || [];
  const lines = [];
  const taken = new Set();
  for (const need of NEEDS) {
    if (!need.wanted(answers)) continue;
    const items = list.filter((m) => !taken.has(m) && sectionOf(m.program.category) === need.id);
    items.forEach((m) => taken.add(m));
    if (items.length) lines.push(line(need.id, need.label(answers), items));
  }
  // Someone in a crisis starts with housing; otherwise the need holding the
  // strongest first match goes first, so the plan opens on the best step.
  if (!(answers.circumstances?.crisis || answers.circumstances?.unhoused)) {
    const rank = (l) => list.indexOf(l.items[0]) + (l.strong ? 0 : list.length);
    lines.sort((x, y) => rank(x) - rank(y));
  }
  if (answers.help.includes('rental')) {
    const at = lines.findIndex((l) => l.id === 'housing');
    lines.splice(at === -1 ? lines.length : at + 1, 0, { id: 'rentals', label: answers.maxRent ? `Rentals under ${money(answers.maxRent)}` : 'Rentals near you', items: [], strong: 0 });
  }
  const other = list.filter((m) => !taken.has(m));
  if (other.length) lines.push(line('other', lines.length ? 'Other help' : 'Programs that may help', other));
  return lines;
}

function line(id, label, items) {
  // Strong matches first inside a need, otherwise the matcher's order.
  const sorted = [...items.filter((m) => m.verdict === 'likely'), ...items.filter((m) => m.verdict !== 'likely')];
  return { id, label, items: sorted, strong: sorted.filter((m) => m.verdict === 'likely').length };
}

/** The first line that has neither a choice nor a skip. */
export function currentLine(lines, chosen, skipped) {
  return lines.find((l) => !(chosen[l.id] && [].concat(chosen[l.id]).length) && !skipped.has(l.id)) || null;
}

/** "2 strong matches", "5 to check" - a line's count in plain words. */
export function lineCount(l, rentalCount = null) {
  if (l.id === 'rentals') return rentalCount == null ? '' : `${rentalCount} to look at`;
  if (l.strong) return `${l.strong} strong match${l.strong === 1 ? '' : 'es'}`;
  return `${l.items.length} to check`;
}

// --- Plan state, shared by the hub and the My plan page -----------------------
// { chosen: { [lineId]: ref[] }, skipped: Set<lineId> } in this tab's
// sessionStorage. A need can hold more than one choice (ACCESS and the
// Section 8 waitlist, say). Plans saved before that held one ref per need.
export const PLAN_KEY = 'toto-hub-plan';

export function normalizePlan(raw) {
  const chosen = {};
  for (const [id, refs] of Object.entries(raw?.chosen || {})) {
    const list = (Array.isArray(refs) ? refs : [refs]).filter((r) => r && r.id != null);
    if (list.length) chosen[id] = list;
  }
  return { chosen, skipped: new Set(raw?.skipped || []), focus: null };
}

export function readPlan(storage = globalThis.sessionStorage) {
  try { return normalizePlan(JSON.parse(storage.getItem(PLAN_KEY) || 'null')); } catch { return normalizePlan(null); }
}

export function writePlan(plan, storage = globalThis.sessionStorage) {
  try { storage.setItem(PLAN_KEY, JSON.stringify({ chosen: plan.chosen, skipped: [...plan.skipped] })); } catch { /* private mode */ }
}

export const choicesFor = (plan, lineId) => plan.chosen[lineId] || [];
export const isChosen = (plan, lineId, id) => choicesFor(plan, lineId).some((r) => String(r.id) === String(id));

/** Adds the ref to the need, or takes it out if it is already there. Returns true when added. */
export function toggleChoice(plan, lineId, ref) {
  const list = choicesFor(plan, lineId);
  if (list.some((r) => String(r.id) === String(ref.id))) {
    const rest = list.filter((r) => String(r.id) !== String(ref.id));
    if (rest.length) plan.chosen[lineId] = rest; else delete plan.chosen[lineId];
    return false;
  }
  plan.chosen[lineId] = [...list, ref];
  plan.skipped.delete(lineId);
  return true;
}

/** Needs decided (chosen or skipped) out of all needs. */
export function planProgress(lines, plan) {
  const decided = lines.filter((l) => choicesFor(plan, l.id).length || plan.skipped.has(l.id)).length;
  return [decided, lines.length];
}

/** "Photo ID; proof of income (last 30 days); lease" -> one item each, for the plan's checklist. */
export function splitDocuments(text) {
  return String(text || '')
    .split(/\s*(?:;|\n|\u2022|\s-\s)\s*/)
    .map((d) => d.replace(/^[,.\s]+|[,.\s]+$/g, ''))
    .filter((d) => d.length > 2 && d.length < 160);
}
