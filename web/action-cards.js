// Action cards in the chat (overhaul phase 4, zack 2026-12-20: "tap only for
// private details"). The assistant can only SUGGEST: a private profile answer
// (disability, crisis, veteran, pregnancy, at risk of losing housing), adding
// a program to the plan, or a plan status with a follow-up date. This module
// shows each suggestion as a card and writes it, as the signed-in person
// (own-row RLS), only when they tap. No innerHTML: nodes are built with el().
//
// describeAction() is DOM-free so it can be tested on its own.

import { saveProfile, saveOpportunity, updateSavedTracking } from './profile.js?v=__BUILD__';
import { readPlan, writePlan, setTracking, statusInfo } from './hub/plan.js?v=__BUILD__';
import { el } from './account-ui.js?v=__BUILD__';

const PRIVATE_LABELS = {
  has_disability: 'Someone in your household has a disability',
  in_crisis: 'Facing an eviction, shutoff or losing your home',
  is_veteran: 'Someone in your household is a veteran',
  is_pregnant: 'Someone in your household is pregnant',
  at_risk_of_homelessness: 'At risk of losing your housing',
};

const yesNo = (v) => (v === true ? 'Yes' : v === false ? 'No' : String(v));

function dateLabel(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

/** { title, rows: [[label, value]], why, confirm, done } for one suggestion, or null if it is not one we know. */
export function describeAction(action) {
  if (!action || typeof action !== 'object') return null;
  if (action.type === 'profile') {
    const rows = Object.entries(action.fields || {})
      .filter(([k]) => k in PRIVATE_LABELS)
      .map(([k, v]) => [PRIVATE_LABELS[k], yesNo(v)]);
    if (!rows.length) return null;
    return {
      title: 'Keep this in your profile?',
      rows,
      why: 'Private. Only used to find programs that fit, and never shared without your OK.',
      confirm: 'Save to my profile',
      done: 'Saved to your profile',
      private: true,
    };
  }
  if (action.type === 'plan_add' && action.program_id) {
    return { title: action.program_name || 'This program', rows: [], why: null, confirm: 'Add to my plan', done: 'Added to your plan' };
  }
  if (action.type === 'plan_status' && action.program_id) {
    const rows = [['Status', statusInfo(action.status).label]];
    if (action.follow_up_on) rows.push(['Follow up', dateLabel(action.follow_up_on)]);
    if (action.contact) rows.push(['Talked to', action.contact]);
    if (action.note) rows.push(['Note', action.note]);
    return { title: `Update ${action.program_name || 'this program'} in your plan?`, rows, why: null, confirm: 'Save to my plan', done: 'Saved to your plan' };
  }
  return null;
}

/** Writes one suggestion as the person. Resolves true when it was saved. */
export async function applyAction(action) {
  if (action.type === 'profile') {
    const fields = Object.fromEntries(Object.entries(action.fields || {}).filter(([k]) => k in PRIVATE_LABELS));
    return Boolean(await saveProfile(fields));
  }
  const ref = { kind: 'program', id: action.program_id, name: action.program_name };
  if (action.type === 'plan_add') return saveOpportunity(ref);
  if (action.type === 'plan_status') {
    const t = { status: action.status, followUp: action.follow_up_on, note: action.note, contact: action.contact };
    // The tab's plan follows too, so My plan shows it at once.
    const plan = readPlan();
    const kept = setTracking(plan, ref, t);
    writePlan(plan);
    return updateSavedTracking(ref, { status: kept.status, followUp: kept.followUp, note: kept.note, contact: kept.contact });
  }
  return false;
}

/**
 * The card. onDone(action) runs after a successful save so the page can
 * update what it shows (the hub's plan, its answers).
 */
export function actionCard(action, { onDone } = {}) {
  const d = describeAction(action);
  if (!d) return null;
  const status = el('p', { class: 'act__status', role: 'status' });
  const yes = el('button', { type: 'button', class: 'primary', text: d.confirm });
  const no = el('button', { type: 'button', class: 'ghost', text: 'Not now' });
  const row = el('div', { class: 'row' }, [yes, no]);
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    no.disabled = true;
    status.textContent = 'Saving…';
    const ok = await applyAction(action).catch(() => false);
    if (!ok) {
      yes.disabled = false;
      no.disabled = false;
      status.textContent = 'That didn’t save. Check your connection and try again.';
      return;
    }
    row.remove();
    status.textContent = `${d.done} ✓`;
    status.className = 'act__status act__status--done';
    onDone?.(action);
  });
  no.addEventListener('click', () => {
    row.remove();
    status.textContent = 'Nothing was saved.';
  });
  return el('div', { class: `act${d.private ? ' act--private' : ''}` }, [
    el('p', { class: 'act__h', text: d.title }),
    d.rows.length
      ? el('ul', { class: 'act__list' }, d.rows.map(([k, v]) => el('li', {}, [el('span', { text: k }), el('b', { text: v })])))
      : null,
    d.why ? el('p', { class: 'act__why', text: d.why }) : null,
    row,
    status,
  ]);
}
