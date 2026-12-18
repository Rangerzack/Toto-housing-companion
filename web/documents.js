// What Toto keeps for a signed-in person, shown on the profile and dashboard:
//   - documentsSection(): every application prepared in Ask Toto (signed copy
//     when there is one) plus the ROI and E-signature release.
//   - renderSavedAnswers(): answers typed on a form's review screen (address,
//     landlord, utility companies) that fill the next form, editable here.
// No innerHTML anywhere: these pages hold a session in localStorage.
import { authedFetch, currentUser } from './auth.js?v=__BUILD__';
import { el } from './account-ui.js?v=__BUILD__';
import { intake, loadRelease, RELEASE_TITLE } from './signature.js?v=__BUILD__';
import { ANSWER_FIELDS } from './form-answers.js?v=__BUILD__';

const when = (iso) => new Date(iso).toLocaleDateString();

/** A "Your documents" section, or null when there is nothing yet. */
export async function documentsSection({ manageHref = null, sectionClass = 'dash-section', titleClass = 'dash-section__title' } = {}) {
  const res = await authedFetch('applications?select=id,program_name,status,approved_at,signed_at&status=neq.draft&order=created_at.desc&limit=50');
  const apps = res.ok ? await res.json() : [];
  const release = await loadRelease().catch(() => null);
  if (!apps.length && !release) return null;
  const status = el('p', { class: 'form-message', role: 'status' });
  const download = (step, body) => async () => {
    try { location.assign((await intake(step, body)).url); } catch (e) { status.textContent = e.message; }
  };
  const items = apps.map((a) => el('li', { class: 'result result--program' }, [
    el('h3', { class: 'result__name', text: a.program_name }),
    el('p', { class: 'result__admin', text: a.signed_at ? `Signed ${when(a.signed_at)}` : `Approved ${when(a.approved_at)} · not signed` }),
    el('div', { class: 'result__cardactions' }, [
      el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: 'Download',
        onclick: () => download('deliver', { application_id: a.id, channel: 'download', idempotency_key: crypto.randomUUID() })() }),
    ]),
  ]));
  if (release) items.unshift(el('li', { class: 'result result--program' }, [
    el('h3', { class: 'result__name', text: RELEASE_TITLE }),
    el('p', { class: 'result__admin', text: release.active ? `Signed ${when(release.signed_at)}` : release.revoked_at ? 'Withdrawn' : 'Needs signing again' }),
    el('div', { class: 'result__cardactions' }, [
      el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: 'Download', onclick: download('release-download', {}) }),
      manageHref ? el('a', { class: 'btn btn--ghost btn--sm', href: manageHref, text: 'Manage' }) : null,
    ]),
  ]));
  return el('section', { class: sectionClass, id: 'documents-section' }, [
    el('div', { class: 'dash-section__head' }, [el('h2', { class: titleClass, text: 'Your documents' })]),
    el('p', { text: 'Every form Toto fills in for you is kept here.' }),
    el('ul', { class: 'results__list' }, items),
    status,
  ]);
}

/** Saved form answers, editable. Clearing a box and saving removes that answer. */
export function renderSavedAnswers(host, profile) {
  let saved = Object.fromEntries(Object.entries(profile?.form_answers ?? {})
    .filter(([k, v]) => ANSWER_FIELDS[k] && typeof v === 'string' && v.trim()));
  const draw = () => {
    const keys = Object.keys(ANSWER_FIELDS).filter((k) => k in saved);
    if (!keys.length) { host.replaceChildren(); return; }
    const status = el('p', { class: 'form-message', role: 'status' });
    const inputs = keys.map((k) => el('input', {
      type: 'text', id: `ans-${k}`, value: saved[k], maxlength: String(ANSWER_FIELDS[k].max), autocomplete: 'off',
    }));
    const save = el('button', { type: 'button', class: 'btn btn--primary', text: 'Save changes' });
    save.addEventListener('click', async () => {
      const next = {};
      keys.forEach((k, i) => { const v = inputs[i].value.replace(/\s+/g, ' ').trim(); if (v) next[k] = v.slice(0, ANSWER_FIELDS[k].max); });
      save.disabled = true;
      try {
        const res = await authedFetch(`profiles?user_id=eq.${encodeURIComponent(currentUser().id)}`, {
          method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ form_answers: next }),
        });
        if (!res.ok) throw new Error('Couldn’t save those answers. Try again.');
        saved = next;
        draw();
        host.querySelector('.form-message').textContent = 'Saved. Your next form will use these.';
      } catch (e) { save.disabled = false; status.textContent = e.message; }
    });
    host.replaceChildren(el('section', { class: 'psection release-section', 'aria-labelledby': 'answers-title' }, [
      el('h2', { id: 'answers-title', text: 'Saved for your applications' }),
      el('p', { text: 'Answers you typed on an application form. Toto fills them into the next form so you never type them twice. Clear a box to remove it.' }),
      ...keys.map((k, i) => el('div', { class: 'field' }, [el('label', { for: `ans-${k}`, text: ANSWER_FIELDS[k].label }), inputs[i]])),
      save, status,
    ]));
  };
  draw();
}
