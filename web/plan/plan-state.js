// Shared by My plan (web/plan/) and Matches (web/matches/): where the answers
// come from, how saved items fill the plan, and how a change is kept. The
// hub's chat builds the same plan (sessionStorage 'toto-hub-plan'); signed in,
// every choice is also a saved item and its status lives on that row
// (0024_plan_status). Guests keep everything in this tab only.

import { loadProfile, profileToAnswers, loadSaved, saveOpportunity, unsaveOpportunity, updateSavedTracking, markApplied } from '../profile.js?v=__BUILD__';
import { blankAnswers } from '../hub/flow.js?v=__BUILD__';
import { isChosen, toggleChoice, setTracking, trackingFromRow, trackKey, ELSEWHERE } from '../hub/plan.js?v=__BUILD__';

const HUB_SESSION = 'toto-hub';

/** This tab's chat answers first (freshest), then the saved profile. Null for a guest with neither. */
export async function readAnswers(user) {
  try {
    const raw = JSON.parse(sessionStorage.getItem(HUB_SESSION) || 'null');
    if (raw?.answers?.state) return { ...blankAnswers(), ...raw.answers };
  } catch { /* fall through */ }
  if (!user) return null;
  const profile = await loadProfile().catch(() => null);
  if (!profile?.state) return null;
  return { ...blankAnswers(), ...profileToAnswers(profile) };
}

/** Keeps a change of answers (the nearby switch) in this tab's chat session. */
export function rememberAnswer(field, value) {
  try {
    const raw = JSON.parse(sessionStorage.getItem(HUB_SESSION) || 'null');
    if (!raw?.answers) return;
    raw.answers[field] = value;
    sessionStorage.setItem(HUB_SESSION, JSON.stringify(raw));
  } catch { /* private mode */ }
}

/** A waitlist building (affordable_properties row) as a saved listing snapshot. */
export function waitlistSnapshot(property) {
  return {
    kind: 'affordable',
    name: property.property_name,
    address: property.street_address || null,
    city: property.city || null,
    phone: property.phone || null,
    url: property.application_url || (/^https:\/\//.test(property.webpage || '') ? property.webpage : null),
    waitlist: property.waitlist_status || null,
    county: property.county || null,
    state: property.state_code || null,
    estimate: property.waitlist_estimate || null,
  };
}

/**
 * What is saved to the account fills the plan, on any device: programs go to
 * the need that holds them, rentals to the rentals need, waitlist buildings
 * to 'waitlists'. Each row's status (when the columns exist) wins over the
 * tab's copy, since it is the one that follows the person.
 */
export async function mergeSaved(plan, lines) {
  const saved = await loadSaved().catch(() => []);
  const lineOf = new Map();
  for (const line of lines) for (const m of line.items) lineOf.set(m.program.program_id, line.id);
  for (const row of saved) {
    let ref = null;
    let lineId = null;
    if (row.kind === 'program') {
      // Not in today's results (another area, or a changed answer): kept
      // apart, never dropped (REGION-1).
      lineId = lineOf.get(row.program_id) || ELSEWHERE;
      ref = { kind: 'program', id: row.program_id, name: row.program_id };
    } else if (row.kind === 'listing' && row.snapshot) {
      lineId = row.snapshot.kind === 'affordable' ? 'waitlists' : 'rentals';
      ref = { kind: 'listing', id: row.listing_id, name: row.snapshot.name || row.snapshot.address || 'Rental', snapshot: row.snapshot };
    }
    if (!ref || !lineId) continue;
    if (!isChosen(plan, lineId, ref.id)) toggleChoice(plan, lineId, ref);
    const t = trackingFromRow(row);
    if (Object.keys(t).length) plan.track = { ...(plan.track || {}), [trackKey(ref)]: t };
  }
  return saved;
}

/** Adds or removes one thing; signed in, the saved item follows. Returns true when added. */
export function persistChoice(user, plan, lineId, ref) {
  const added = toggleChoice(plan, lineId, ref);
  if (user) (added ? saveOpportunity({ kind: ref.kind, id: ref.id, snapshot: ref.snapshot }) : unsaveOpportunity({ kind: ref.kind, id: ref.id })).catch(() => {});
  return added;
}

/**
 * Keeps a status/note/contact/follow-up change. Always kept in the tab;
 * signed in, also on the saved item. "Application submitted" on a program
 * also records "I applied", which the older dashboard reads.
 * Resolves to 'account' | 'tab'.
 */
export async function persistTracking(user, plan, ref, patch) {
  const t = setTracking(plan, ref, patch);
  if (!user) return 'tab';
  if (patch.status === 'submitted' && ref.kind === 'program') markApplied(ref.id).catch(() => {});
  const ok = await updateSavedTracking({ kind: ref.kind, id: ref.id, snapshot: ref.snapshot }, t).catch(() => false);
  return ok ? 'account' : 'tab';
}
