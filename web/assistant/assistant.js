// Ask Toto: the chat panel. The assistant (toto-assistant) talks; intake
// (toto-intake) prepares, and only a button press here approves or sends.
//
// No innerHTML anywhere on this page: the session lives in localStorage, so
// every piece of user or server text goes in through textContent (el()).
import { requireAuth, signOut, currentUser, getAccessToken, authedFetch } from '../auth.js?v=__BUILD__';
import { actionCard } from '../action-cards.js?v=__BUILD__';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js?v=__BUILD__';
import { $, el, renderAccountNav, setMessage } from '../account-ui.js?v=__BUILD__';
import { intake, loadRelease, localDate, renderReleaseForm, RELEASE_TITLE } from '../signature.js?v=__BUILD__';
import { ANSWER_FIELDS } from '../form-answers.js?v=__BUILD__';

if (!requireAuth({ loginPath: '../login/' })) throw new Error('redirecting to sign in');

const FN = `${SUPABASE_URL}/functions/v1`;
const log = $('#chat-log');
const form = $('#chat-form');
const input = $('#chat-input');
const message = $('#page-message');
const user = currentUser();

renderAccountNav($('#account-nav'), {
  user, base: '../',
  onSignOut: async () => { await signOut(); location.replace('../'); },
});

async function callFunction(path, body) {
  const token = await getAccessToken();
  if (!token) throw new Error('Please sign in again.');
  const res = await fetch(`${FN}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

function addMessage(role, text, pending = false) {
  const li = el('li', { class: `chat__msg chat__msg--${role}${pending ? ' chat__msg--pending' : ''}`, text });
  log.append(li);
  log.scrollTop = log.scrollHeight;
  return li;
}

// --- Consent -------------------------------------------------------------
// Consent is asked IN the chat, as a message from Toto with its own
// "I agree" button: at the start when none is on file (or the check fails,
// since agreeing twice is harmless and a missing card blocks screening), and
// again whenever Toto says it needs it.
let lastAsked = null;
let hasConsent = false;
let consentMsg = null;

async function checkConsent() {
  try {
    const res = await authedFetch('profile_consent?select=screening_and_forms');
    const rows = res.ok ? await res.json() : [];
    hasConsent = rows[0]?.screening_and_forms === true;
  } catch {
    hasConsent = false;
  }
  if (!hasConsent) showConsentCard();
}

function showConsentCard() {
  if (hasConsent) return;
  consentMsg?.remove();
  const button = el('button', { type: 'button', class: 'btn btn--primary btn--sm', text: 'I agree' });
  const note = el('span', { class: 'chat__consentnote', role: 'status' });
  consentMsg = el('li', { class: 'chat__msg chat__msg--assistant chat__msg--consent' }, [
    el('strong', { class: 'chat__consenttitle', text: 'Before we start' }),
    el('span', { text: 'I use your profile answers to check programs and to fill in forms for you to review. Nothing is sent anywhere unless you approve it. Never type a Social Security, bank or card number here. I remove them.' }),
    el('span', { class: 'chat__consentrow' }, [button, note]),
  ]);
  button.addEventListener('click', async () => {
    button.disabled = true;
    const res = await authedFetch('profile_consent?on_conflict=user_id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: user.id, screening_and_forms: true, consented_at: new Date().toISOString() }),
    }).catch(() => null);
    if (!res?.ok) {
      button.disabled = false;
      note.textContent = 'Couldn’t save that. Please try again.';
      return;
    }
    hasConsent = true;
    button.replaceWith(el('span', { class: 'chat__consentdone', text: 'Agreed ✓' }));
    // Pick up where they left off: ask Toto again what they just asked.
    if (lastAsked) send(lastAsked);
    else input.focus();
  });
  log.append(consentMsg);
  log.scrollTop = log.scrollHeight;
  button.focus({ preventScroll: true });
}

// --- Results ---------------------------------------------------------------
const GROUPS = [
  ['Likely eligible', 'likely'],
  ['May qualify', 'maybe'],
  ['Other resources that may help', 'other'],
];

function resultCard(r, kind) {
  const facts = [];
  if (kind === 'other') facts.push('Eligibility details not on file — contact them to check.');
  if (!r.verified) facts.push('Not yet verified.');
  if (!r.has_form) facts.push('No application form on file.');
  const meta = [
    r.last_verified ? `Last verified ${r.last_verified}` : null,
    r.contact?.phone ? `Phone ${r.contact.phone}` : null,
  ].filter(Boolean).join(' · ');
  return el('li', { class: 'tcard' }, [
    el('span', { class: `tcard__label tcard__label--${kind}`, text: r.label }),
    r.open_now?.label ? el('span', { class: `tag tag--${r.open_now.state === 'closed' ? 'closed' : 'soon'}`, text: r.open_now.label }) : null,
    el('p', { class: 'tcard__name', text: r.program_name }),
    r.bundled_with ? el('p', { class: 'bundle-note', text: `↳ ${r.bundled_with.note}` }) : null,
    r.also_opens?.length ? el('p', { class: 'bundle-note', text: `Applying here also opens: ${r.also_opens.join(', ')}.` }) : null,
    facts.length ? el('p', { text: facts.join(' ') }) : null,
    r.reasons?.length ? el('ul', {}, r.reasons.slice(0, 3).map((t) => el('li', { text: t }))) : null,
    kind !== 'other' && r.to_confirm?.length ? el('ul', {}, r.to_confirm.slice(0, 3).map((t) => el('li', { text: `To confirm: ${t}` }))) : null,
    el('p', { class: 'tcard__meta' }, [
      meta,
      r.source_url ? ' · ' : null,
      r.source_url ? el('a', { href: r.source_url, target: '_blank', rel: 'noopener noreferrer', text: 'Source' }) : null,
    ]),
  ]);
}

// "May qualify" programs each hinge on something we haven't asked yet. Rather
// than a long list, show the few questions that would sort them out and offer
// to ask them; the cards stay one tap away (nothing is hidden for good).
const OPEN_QUESTIONS = [
  [/crisis|eviction|shutoff|displacement/i, 'Are you facing a shutoff, eviction or having to leave your home?'],
  [/disabilit/i, 'Does anyone in your home have a disability?'],
  [/veteran/i, 'Has anyone in your home served in the military?'],
  [/\bage\b|62|60|65|senior/i, 'Is anyone in your home 60 or older?'],
  [/service area|cover/i, 'Which city or town do you live in?'],
];

function openQuestions(rows) {
  const text = rows.flatMap((r) => r.to_confirm || []).join(' ');
  return OPEN_QUESTIONS.filter(([re]) => re.test(text)).map(([, q]) => q);
}

function maybeSection(rows, insights) {
  // The server ranks the questions by how many programs each would settle;
  // the keyword list is only a fallback for an older function.
  const ranked = (insights?.questions || []).filter((q) => q.touches > 0);
  const questions = ranked.length ? ranked.map((q) => q.question) : openQuestions(rows);
  const ask = el('button', { type: 'button', class: 'btn btn--primary', text: 'Answer a few questions' });
  ask.addEventListener('click', () => {
    input.value = 'Please ask me the questions that would sort out the "May qualify" programs.';
    form.requestSubmit();
  });
  return el('section', { class: 'tgroup tgroup--maybe' }, [
    el('h2', { class: 'tgroup__title', text: `May qualify (${rows.length})` }),
    el('p', { text: `${rows.length} more programs could fit, depending on ${questions.length > 1 ? 'a few things' : 'one thing'} Toto hasn't asked yet:` }),
    questions.length ? el('ul', {}, questions.map((q) => el('li', { text: q }))) : null,
    ask,
    el('details', { class: 'tgroup__more' }, [
      el('summary', { text: `Show all ${rows.length} anyway` }),
      el('ol', { class: 'tlist' }, rows.map((r) => resultCard(r, 'maybe'))),
    ]),
  ]);
}

function renderResults(results, insights) {
  const host = $('#chat-results');
  host.replaceChildren();
  for (const [label, kind] of GROUPS) {
    const rows = results.filter((r) => r.label === label);
    if (!rows.length) continue;
    if (kind === 'maybe') { host.append(maybeSection(rows, insights)); continue; }
    host.append(el('section', { class: 'tgroup' }, [
      el('h2', { class: 'tgroup__title', text: `${label} (${rows.length})` }),
      el('ol', { class: 'tlist' }, rows.map((r) => resultCard(r, kind))),
    ]));
  }
  const missed = insights?.near_misses || [];
  if (missed.length) {
    host.append(el('section', { class: 'tgroup' }, [
      el('details', {}, [
        el('summary', { class: 'tgroup__title', text: `Just missed (${missed.length})` }),
        el('p', { text: 'Your income estimate is a little over these limits. It may still be worth a call.' }),
        el('ol', { class: 'tlist' }, missed.map((m) => el('li', { class: 'tcard' }, [
          el('p', { class: 'tcard__name', text: m.program_name }),
          el('ul', {}, m.ways.map((w) => el('li', { text: w }))),
        ]))),
      ]),
    ]));
  }
}

// --- Review and approve ----------------------------------------------------
function renderReview(prep) {
  const host = $('#chat-review');
  const p = prep.preview;
  const status = el('p', { class: 'form-message' });
  let approved = false;

  const deliver = (channel) => async () => {
    try {
      const out = await callFunction('toto-intake/deliver', {
        application_id: prep.application_id, channel, idempotency_key: crypto.randomUUID(),
      });
      if (channel === 'download' && out.url) location.assign(out.url);
      status.textContent = channel === 'email' ? `Sent to ${user.email}.` : channel === 'save' ? 'Saved to your Annum account.' : '';
    } catch (e) { status.textContent = e.message; }
  };
  const signHost = el('div', { class: 'review__sign' });
  const actions = el('div', { class: 'review__actions', hidden: true }, [
    el('button', { type: 'button', class: 'btn btn--ghost', text: 'Download PDF', onclick: deliver('download') }),
    el('button', { type: 'button', class: 'btn btn--ghost', text: `Email to ${user.email}`, onclick: deliver('email') }),
    el('button', { type: 'button', class: 'btn btn--ghost', text: 'Save to my account', onclick: deliver('save') }),
  ]);
  const approveBtn = el('button', {
    type: 'button', class: 'btn btn--primary', text: 'Approve this',
    onclick: async () => {
      if (approved) return;
      approveBtn.disabled = true;
      try {
        await callFunction('toto-intake/approve', {
          application_id: prep.application_id, preview_hash: prep.preview_hash,
          recipient_email: user.email, idempotency_key: crypto.randomUUID(),
        });
        approved = true;
        approveBtn.hidden = true;
        actions.hidden = false;
        status.textContent = 'Approved. Choose how you want it.';
        if (p.route === 'form') renderSignStep(signHost, prep, status);
      } catch (e) { approveBtn.disabled = false; status.textContent = e.message; }
    },
  });

  const kind = p.route === 'form' ? 'We filled in the program’s own form with these answers.'
    : p.route === 'link' ? 'This program takes applications online. Your packet starts with the link.'
    : 'No application form on file. Your packet lists what to bring and how to apply.';

  host.replaceChildren(el('section', { class: 'review', 'aria-label': 'Review before approving' }, [
    el('h2', { text: `Review: ${p.program_name}` }),
    el('p', { text: kind }),
    p.link ? el('p', {}, [el('a', { href: p.link, target: '_blank', rel: 'noopener noreferrer', text: 'Online application' })]) : null,
    el('dl', {}, Object.entries(p.fields).flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])),
    p.ask?.length ? renderAsk(prep, status) : null,
    p.blanks.length ? el('p', { text: `Left blank for you to fill in by hand: ${p.blanks.join(', ')}.` }) : null,
    p.documents.length ? el('div', {}, [el('h3', { text: 'Documents to bring' }), el('ul', {}, p.documents.map((d) => el('li', { text: d })))]) : null,
    el('p', { text: `If you email it, it goes only to ${user.email}.` }),
    approveBtn, signHost, actions, status,
  ]));
  host.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// --- Questions the form needs ----------------------------------------------
// Answers typed here are saved to the profile (toto-intake/answers) and the
// form is prepared again with them, so this form and every later one has them.
function renderAsk(prep, status) {
  const inputs = prep.preview.ask.map(({ key, label }) => {
    const input = el('input', { type: 'text', id: `ask-${key}`, name: key, autocomplete: 'off', maxlength: String(ANSWER_FIELDS[key]?.max ?? 100) });
    return { key, input, row: el('div', { class: 'field' }, [el('label', { for: `ask-${key}`, text: label }), input]) };
  });
  const btn = el('button', { type: 'submit', class: 'btn btn--ghost', text: 'Save and update the form' });
  const form = el('form', { class: 'review__ask' }, [
    el('h3', { text: 'A few more answers for this form' }),
    el('p', { text: 'Optional. Whatever you fill in is saved to your profile, so the next form fills it in for you.' }),
    ...inputs.map((i) => i.row),
    btn,
  ]);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const answers = Object.fromEntries(inputs.map(({ key, input }) => [key, input.value.trim()]).filter(([, v]) => v));
    if (!Object.keys(answers).length) { status.textContent = 'Fill in at least one answer, or approve the form as it is.'; return; }
    btn.disabled = true;
    try {
      const next = await callFunction('toto-intake/answers', { application_id: prep.application_id, answers });
      renderReview(next);
      $('#chat-review .form-message').textContent = 'Saved to your profile. The form below now includes those answers.';
    } catch (e) { btn.disabled = false; status.textContent = e.message; }
  });
  return form;
}

// --- Signing ---------------------------------------------------------------
// A filled form can be signed with the person's signature on file. If they
// haven't signed the ROI and E-signature release yet, it appears here first.
// Signing is optional: they can still download it and sign by hand.
async function renderSignStep(host, prep, status) {
  const p = prep.preview;
  const signBtn = el('button', { type: 'button', class: 'btn btn--primary', text: 'Sign with my signature on file' });
  signBtn.addEventListener('click', async () => {
    signBtn.disabled = true;
    try {
      await intake('sign', { application_id: prep.application_id, idempotency_key: crypto.randomUUID(), local_date: localDate() });
      host.replaceChildren(el('p', { class: 'review__signed', text: 'Signed. Download, email or save the signed copy below.' }));
    } catch (e) { signBtn.disabled = false; status.textContent = e.message; }
  });
  const showSign = () => host.replaceChildren(el('div', {}, [
    el('p', { text: 'This form needs your signature. Toto will put your signature, printed name and today’s date where the form asks for them.' }),
    signBtn,
  ]));
  const release = await loadRelease().catch(() => null);
  if (release?.active) { showSign(); return; }
  const formHost = el('div', {});
  host.replaceChildren(el('div', {}, [
    el('p', { text: `Before Toto can sign forms for you, sign your ${RELEASE_TITLE} once. It is saved on your profile.` }),
    formHost,
  ]));
  const defaultName = [p.fields['First name'], p.fields['Last name']].filter(Boolean).join(' ');
  renderReleaseForm(formHost, { defaultName, onSigned: showSign });
}

// --- Chat ------------------------------------------------------------------
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  addMessage('user', text);
  await send(text);
});

// The person's own date, so "call back Monday" lands on the right day.
function isoToday(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function send(text) {
  lastAsked = text;
  const pending = addMessage('assistant', 'Toto is thinking…', true);
  $('#chat-send').disabled = true;
  try {
    const out = await callFunction('toto-assistant', { message: text, local_date: isoToday() });
    pending.remove();
    addMessage('assistant', out.reply);
    // Suggestions Toto can't act on alone: one card each, saved only on a tap.
    for (const action of out.actions || []) {
      const card = actionCard(action);
      if (card) { log.append(el('li', { class: 'chat__card' }, [card])); log.scrollTop = log.scrollHeight; }
    }
    if (out.results) renderResults(out.results, out.insights);
    if (out.application) renderReview(out.application);
    if (out.needs_consent) showConsentCard();
  } catch (e) {
    pending.remove();
    addMessage('assistant', e.message);
  } finally {
    $('#chat-send').disabled = false;
    if (hasConsent) input.focus();
  }
}
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
});

addMessage('assistant', `Hi! I can check housing and utility programs near you and help you get an application ready. What do you need help with?`);

// Starters: one tap instead of a blank box. They go through the same submit
// path as typed text, so consent and redaction apply exactly the same.
const STARTERS = [
  'What might I qualify for?',
  'Help with my heating or electric bill',
  "I'm behind on rent",
  'Help me fill out an application',
];
const starters = el('div', { class: 'chat__starters', role: 'group', 'aria-label': 'Suggestions' },
  STARTERS.map((text) => el('button', {
    type: 'button',
    class: 'chip-btn',
    text,
    onclick: () => { starters.remove(); input.value = text; form.requestSubmit(); },
  })));
log.after(starters);
form.addEventListener('submit', () => starters.remove(), { once: true });

checkConsent().catch(() => {});
