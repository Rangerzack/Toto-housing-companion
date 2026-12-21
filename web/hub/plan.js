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
  const track = {};
  for (const [key, t] of Object.entries(raw?.track || {})) {
    if (t && typeof t === 'object') track[key] = cleanTracking(t);
  }
  return { chosen, skipped: new Set(raw?.skipped || []), track, focus: null };
}

export function readPlan(storage = globalThis.sessionStorage) {
  try { return normalizePlan(JSON.parse(storage.getItem(PLAN_KEY) || 'null')); } catch { return normalizePlan(null); }
}

export function writePlan(plan, storage = globalThis.sessionStorage) {
  try { storage.setItem(PLAN_KEY, JSON.stringify({ chosen: plan.chosen, skipped: [...plan.skipped], track: plan.track || {} })); } catch { /* private mode */ }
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

// Programs in the plan that today's results no longer hold: the person moved
// area (or state), or changed an answer (pilot readiness REGION-1). They are
// kept, with their status and notes, and shown apart as "may no longer serve
// your area"; they are never silently dropped. 'elsewhere' holds saved items
// that never had a need in this area (mergeSaved).
export const ELSEWHERE = 'elsewhere';

/** [{ lineId, ref }] for every program choice not among the current results. */
export function programsOutsideResults(plan, lines) {
  const current = new Set(lines.flatMap((l) => l.items.map((m) => String(m.program.program_id))));
  const out = [];
  const seen = new Set();
  for (const [lineId, refs] of Object.entries(plan.chosen)) {
    for (const ref of refs) {
      if (ref.kind !== 'program' || current.has(String(ref.id)) || seen.has(String(ref.id))) continue;
      seen.add(String(ref.id));
      out.push({ lineId, ref });
    }
  }
  return out;
}

// Pilot readiness MATCH-3: lower-relevance programs (tax help, employment,
// anything outside the needs the person named, and records with no rules on
// file or not yet verified) are kept but shown after the rest, behind a
// "More helpful resources" disclosure. Presentation only: verdicts and the
// matcher's order are untouched, and a need filter shows everything in it.
export const isOtherResource = (m, lineId) => lineId === 'other' || m.rulesOnFile === false || m.verified === false;

/** { main, others } in the matcher's order. lineOf: program_id -> need id. */
export function splitByRelevance(matches, lineOf) {
  const main = [];
  const others = [];
  for (const m of matches) (isOtherResource(m, lineOf.get(m.program.program_id) || 'other') ? others : main).push(m);
  return { main, others };
}

/** Needs decided (chosen or skipped) out of all needs. */
export function planProgress(lines, plan) {
  // A choice counts only while the need still holds it: a program kept from
  // another area (programsOutsideResults) doesn't decide today's need.
  const holds = (l, ref) => !l.items?.length || ref.kind !== 'program' || l.items.some((m) => String(m.program.program_id) === String(ref.id));
  const decided = lines.filter((l) => choicesFor(plan, l.id).some((ref) => holds(l, ref)) || plan.skipped.has(l.id)).length;
  return [decided, lines.length];
}

/** "Photo ID; proof of income (last 30 days); lease" -> one item each, for the plan's checklist. */
export function splitDocuments(text) {
  return String(text || '')
    .split(/\s*(?:;|\n|\u2022|\s-\s)\s*/)
    .map((d) => d.replace(/^[,.\s]+|[,.\s]+$/g, ''))
    .filter((d) => d.length > 2 && d.length < 160);
}

// --- Statuses (phase 3; the nine from zack's brief) ---------------------------
// Each thing in the plan carries a status, a note, who was contacted and a
// follow-up date. Guests keep them in this tab (plan.track); signed in they
// are also written to the saved item (saved_opportunities, migration 0024).
// Status is separate from eligibility and from availability: it is what the
// person has done, never what a program decided unless they say so.
export const STATUSES = [
  { id: 'saved', label: 'Saved', tone: 'grey' },
  { id: 'not_started', label: 'Not started', tone: 'grey' },
  { id: 'preparing', label: 'Preparing documents', tone: 'warn' },
  { id: 'contacted', label: 'Contacted provider', tone: 'warn' },
  { id: 'submitted', label: 'Application submitted', tone: 'ok' },
  { id: 'waitlist', label: 'On waitlist', tone: 'warn' },
  { id: 'follow_up', label: 'Follow-up needed', tone: 'rose' },
  { id: 'approved', label: 'Approved', tone: 'ok' },
  { id: 'not_approved', label: 'Not approved', tone: 'grey' },
];
export const STATUS_IDS = STATUSES.map((s) => s.id);
export const statusInfo = (id) => STATUSES.find((s) => s.id === id) || STATUSES[1];

export const trackKey = (ref) => `${ref.kind}:${ref.id}`;

function cleanTracking(t) {
  const out = {};
  if (STATUS_IDS.includes(t.status)) out.status = t.status;
  if (typeof t.note === 'string' && t.note.trim()) out.note = t.note.trim().slice(0, 2000);
  if (typeof t.contact === 'string' && t.contact.trim()) out.contact = t.contact.trim().slice(0, 200);
  if (typeof t.followUp === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.followUp)) out.followUp = t.followUp;
  return out;
}

/**
 * What the plan knows about one item. Applied (the older "I applied" record)
 * reads as submitted; a rental or waitlist building starts as Saved, a
 * program as Not started.
 */
export function trackingFor(plan, ref, { applied = false } = {}) {
  const t = (plan.track || {})[trackKey(ref)] || {};
  const status = t.status || (applied ? 'submitted' : ref.kind === 'listing' ? 'saved' : 'not_started');
  return { status, note: t.note || '', contact: t.contact || '', followUp: t.followUp || '' };
}

/** Merges a change into the plan's record for one item. Returns the cleaned record. */
export function setTracking(plan, ref, patch) {
  plan.track = plan.track || {};
  const key = trackKey(ref);
  // An empty value clears that field; an invalid one leaves it as it was.
  const next = { ...(plan.track[key] || {}) };
  for (const [field, value] of Object.entries(patch)) {
    if (value == null || value === '') { delete next[field]; continue; }
    const ok = cleanTracking({ [field]: value });
    if (field in ok) next[field] = ok[field];
  }
  if (Object.keys(next).length) plan.track[key] = next; else delete plan.track[key];
  return next;
}

/** A saved row (saved_opportunities) as plan tracking, for rows that carry it. */
export function trackingFromRow(row) {
  return cleanTracking({ status: row?.status, note: row?.note, contact: row?.contact, followUp: row?.follow_up_on });
}

/** "Follow up today", "Follow up Dec 28", "Follow-up was Dec 2" - null when no date. */
export function followUpLabel(iso, today = new Date()) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const due = new Date(y, m - 1, d);
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const short = due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const diff = Math.round((due - day) / 86400000);
  if (diff < 0) return { text: `Follow-up was ${short}`, due: true };
  if (diff === 0) return { text: 'Follow up today', due: true };
  return { text: `Follow up ${short}`, due: false };
}
