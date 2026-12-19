// Toto hub: set up your profile, then do everything by talking to Toto.
//
// Step 1 of the profile-first redesign (zack, 2026-12-19). The profile is
// built by scripted, tap-to-answer questions (web/hub/flow.js) - not by the AI
// - so it is instant, free and works signed out. Results come from the same
// matcher and data as the screener (one matcher, CLAUDE.md). Free-text chat
// goes to the existing toto-assistant function.
//
// An account is required here (zack, 2026-12-19: "users need a profile
// now"): the profile IS the product, so Toto never asks anything it holds,
// including a saved "no". The anonymous screener at / is unchanged for now.
//
// Nothing here may use innerHTML with user or server text: every node is
// built with textContent through el().
import { STATES, SUPABASE_URL, SUPABASE_ANON_KEY, HOUSING_API_URL, HOUSING_API_HEADERS, CITY_COUNTIES } from '../config.js?v=__BUILD__';
import { screenAll, questionImpact } from '../matcher.js?v=__BUILD__';
import { fetchProgramCatalogue, fetchLimitRows, lookupLimit } from '../data-api.js?v=__BUILD__';
import { fetchListings, screenListings } from '../housing.js?v=__BUILD__';
import { requireAuth, currentUser, signOut, getAccessToken, authedFetch } from '../auth.js?v=__BUILD__';
import { loadProfile, saveProfile, profileToAnswers, answersToProfile, stepsSatisfiedBy } from '../profile.js?v=__BUILD__';
import { CIRCUMSTANCE_FIELDS, knownCircumstances } from './flow.js?v=__BUILD__';
import { encodeShareHash, decodeShareHash } from '../share-hash.js?v=__BUILD__';
import { pickCrisisLine, PHONE_RE } from '../crisis.js?v=__BUILD__';
import { el, $ } from '../account-ui.js?v=__BUILD__';
import { STEPS, blankAnswers, nextStep, applyAnswer, progress, stepsFor, circumstanceOptions, parseMoney } from './flow.js?v=__BUILD__';

const ctx = { states: STATES, impact: null };
const SESSION_KEY = 'toto-hub';
const money = (n) => `$${new Intl.NumberFormat('en-US').format(Math.round(n))}`;
const icon = (id) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${id}`);
  svg.append(use);
  return svg;
};

// --- State ------------------------------------------------------------------
let answers = blankAnswers();
let done = new Set();
let fromProfile = new Set(); // answered before this visit: shown on the pass, not replayed in the thread
let editing = null; // a step id the person chose to change
let fresh = null; // the pass line that just changed, for its one animation
let profileRow = null; // set when signed in and a profile exists
let catalogue = null;
let limits = null;
let limitsKey = '';
let chatLog = []; // free-text turns after the profile is complete
if (!requireAuth({ loginPath: '../signup/' })) throw new Error('redirecting to sign up');
const user = currentUser();
// Circumstances the profile has an answer for, yes OR no: never asked again.
let known = new Set();

function saveSession() {
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ answers, done: [...done] })); } catch { /* private mode */ }
}
function loadSession() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
    if (raw?.answers) { answers = { ...blankAnswers(), ...raw.answers }; done = new Set(raw.done || []); return true; }
  } catch { /* ignore */ }
  return false;
}

// --- Data -------------------------------------------------------------------
async function programs() {
  if (!catalogue) catalogue = await fetchProgramCatalogue();
  return catalogue;
}
async function ensureLimits() {
  const key = answers.areaIds.join(',');
  if (!key || key === limitsKey) return;
  limits = await fetchLimitRows(answers.areaIds, answers.statewideAreaId);
  limitsKey = key;
}
const lookup = (std, tier, size) => lookupLimit(limits, std, tier, size);

// --- Header -----------------------------------------------------------------
function renderAccount() {
  const host = $('#acct');
  host.replaceChildren();
  const here = location.pathname;
  if (user) {
    const initial = (profileRow?.first_name || user.email || '?').trim().charAt(0).toUpperCase();
    host.append(el('details', { class: 'menu' }, [
      el('summary', { class: 'me', 'aria-label': 'Your account', text: initial }),
      el('div', { class: 'menu__list' }, [
        el('a', { href: '../profile/', text: 'Profile and documents' }),
        el('button', { type: 'button', text: 'Sign out', onclick: async () => { await signOut(); sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
      ]),
    ]));
  } else {
    host.append(el('a', { class: 'ghost', href: `../login/?next=${encodeURIComponent(here)}`, text: 'Sign in' }));
  }
}

// --- The profile pass ---------------------------------------------------------
function meter(host, [n, total]) {
  host.replaceChildren(...Array.from({ length: total }, (_, i) => el('i', { class: i < n ? 'on' : '' })));
}

function passContent() {
  const [n, total] = progress(answers, done);
  const complete = !nextStep(answers, done);
  const nodes = [
    el('h2', { text: 'Housing profile' }),
    el('p', { class: 'pass__who', text: complete ? (profileRow?.first_name || 'Your profile') : `${n} of ${total} done` }),
  ];
  const m = el('div', { class: 'meter', 'aria-hidden': 'true' });
  meter(m, [n, total]);
  nodes.push(m);
  const dl = el('dl', { class: 'kv' });
  const current = nextStep(answers, done);
  for (const step of stepsFor(answers)) {
    const has = done.has(step.id);
    const value = has ? step.label(answers, ctx) : step === current ? 'Asking now' : 'Not yet';
    dl.append(el('div', { class: fresh === step.id ? 'fresh' : '' }, [
      el('dt', { text: step.field }),
      el('dd', { class: has ? '' : 'wait', text: value }),
    ]));
  }
  nodes.push(dl);
  if (complete) nodes.push(el('button', { type: 'button', class: 'pass__edit', text: 'Edit', onclick: () => askAgain(stepsFor(answers)[0].id) }));
  return nodes;
}

function renderPass() {
  $('#pass').replaceChildren(...passContent());
  $('#pass-copy').replaceChildren(...passContent());
  const [n, total] = progress(answers, done);
  const complete = !nextStep(answers, done);
  $('#strip-title').textContent = complete && profileRow?.first_name ? `${profileRow.first_name}'s profile` : 'Your profile';
  $('#strip-sub').textContent = complete
    ? [answers.counties.length ? `${answers.counties.join(', ')} County` : null, answers.householdSize ? STEPS.find((s) => s.id === 'household').label(answers) : null].filter(Boolean).join(', ')
    : n ? `${n} of ${total} answered` : `${total} quick questions`;
  meter($('#strip-meter'), complete ? [0, 0] : [n, total]);
  renderPanel(complete);
}

function renderPanel(complete) {
  const host = $('#panel');
  if (!complete) {
    host.replaceChildren(
      el('h2', { text: 'Why these questions' }),
      el('p', { text: 'Toto only asks what changes your matches. Questions about disability or a crisis are optional and never count against you.' }),
      el('p', { text: 'Your answers are saved to your profile, so Toto never asks them twice.' }),
    );
    return;
  }
  host.replaceChildren(
    el('h2', { text: user ? 'Your account' : 'Keep your profile' }),
    user
      ? el('p', { text: 'Your profile is saved. Toto can fill in applications for you to review, and your signed documents are on your profile page.' })
      : el('p', { text: 'Create a free account to save this profile, chat with Toto and get applications filled in for you to review.' }),
    user
      ? el('a', { class: 'ghost', href: '../profile/', text: 'Documents and signature' })
      : el('a', { class: 'ghost', href: `../signup/?next=${encodeURIComponent(location.pathname)}`, text: 'Create an account' }),
  );
}

// --- The conversation -----------------------------------------------------------
function toto(children) {
  return el('div', { class: 'toto' }, [
    el('span', { class: 'toto__av', 'aria-hidden': 'true' }, [icon('home')]),
    el('div', { class: 'toto__body' }, [].concat(children)),
  ]);
}
const p = (text, cls) => el('p', { class: cls, text });

function youSaid(step) {
  return el('div', { class: 'you' }, [
    el('span', { text: step.label(answers, ctx) || '' }),
    el('button', { type: 'button', class: 'you__change', text: 'Change', 'aria-label': `Change: ${step.field}`, onclick: () => askAgain(step.id) }),
  ]);
}

function askAgain(stepId) {
  editing = stepId;
  fromProfile.delete(stepId);
  render({ focusQuestion: true });
}

function finishStep(stepId, value) {
  applyAnswer(answers, stepId, value, ctx);
  done.add(stepId);
  if (stepId === 'circumstances') {
    // Everything offered and left unticked is a "no" worth keeping.
    const patch = {};
    for (const [key, field] of Object.entries(CIRCUMSTANCE_FIELDS)) {
      known.add(key);
      patch[field] = Boolean(answers.circumstances[key]);
    }
    saveProfile(patch).catch(() => {});
  }
  // A changed need can add a question (rent-or-own, rental prefs) that is
  // then asked next; one it no longer applies to drops out by itself.
  fresh = stepId;
  editing = null;
  saveSession();
  persist();
  render({ focusQuestion: true });
}

function pillButton(label, pressed, onclick) {
  return el('button', { type: 'button', class: 'pill', 'aria-pressed': pressed ? 'true' : 'false', text: label, onclick });
}

function questionCard(step) {
  const heading = el('p', { class: 'q', id: `q-${step.id}`, text: step.prompt(answers), tabindex: '-1' });
  const parts = [heading];
  if (step.hint) parts.push(p(step.hint, 'hint'));
  const options = step.options ? step.options(answers, ctx) : [];

  if (step.kind === 'single' || step.kind === 'household') {
    const current = step.id === 'household' ? (done.has('household') ? String(Math.min(6, answers.householdSize)) : null) : answers[step.id];
    parts.push(el('div', { class: 'pills', role: 'group', 'aria-labelledby': heading.id },
      options.map(([v, label]) => pillButton(label, current === v, () => finishStep(step.id, v)))));
    if (step.id === 'household') parts.push(p('More than 6? Pick 6 or more, then tell Toto the exact number later.', 'hint'));
  } else if (step.kind === 'multi') {
    const picked = new Set(
      step.id === 'county' ? answers.counties
        : step.id === 'help' ? answers.help
          : Object.keys(answers.circumstances).filter((k) => answers.circumstances[k]),
    );
    const go = el('button', { type: 'button', class: 'primary', text: step.id === 'circumstances' ? 'Continue' : 'Continue' });
    const why = el('span', { class: 'hint', text: '' });
    const sync = () => {
      go.disabled = step.id !== 'circumstances' && picked.size === 0;
      why.textContent = go.disabled ? 'Pick at least one to continue.' : '';
    };
    const group = el('div', { class: 'pills', role: 'group', 'aria-labelledby': heading.id },
      options.map(([v, label]) => {
        const b = pillButton(label, picked.has(v), () => {
          if (picked.has(v)) picked.delete(v); else picked.add(v);
          b.setAttribute('aria-pressed', picked.has(v) ? 'true' : 'false');
          sync();
        });
        return b;
      }));
    go.addEventListener('click', () => finishStep(step.id, [...picked]));
    sync();
    parts.push(group);
    const row = el('div', { class: 'row' }, [go, why]);
    if (step.id === 'circumstances') {
      row.append(el('button', { type: 'button', class: 'text-btn', text: 'None of these', onclick: () => finishStep('circumstances', []) }));
    }
    parts.push(row);
  } else if (step.kind === 'rent') {
    let beds = answers.bedrooms;
    const input = el('input', { id: 'rent-input', inputmode: 'numeric', autocomplete: 'off', placeholder: 'No limit', value: answers.maxRent ? new Intl.NumberFormat('en-US').format(answers.maxRent) : '' });
    parts.push(el('label', { class: 'field' }, [el('span', { text: '$' }), el('span', { class: 'sr', text: 'Most you could pay in rent each month' }), input, el('span', { text: '/month' })]));
    const group = el('div', { class: 'pills', role: 'group', 'aria-label': 'Bedrooms' },
      options.map(([v, label]) => {
        const b = pillButton(label, beds === v, () => {
          beds = v;
          group.querySelectorAll('.pill').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
        });
        return b;
      }));
    parts.push(p('Bedrooms', 'hint'), group);
    parts.push(el('div', { class: 'row' }, [
      el('button', { type: 'button', class: 'primary', text: 'Continue', onclick: () => finishStep('bedrooms', { bedrooms: beds || 'any', maxRent: parseMoney(input.value) }) }),
    ]));
  } else if (step.kind === 'income') {
    let period = answers.incomePeriod || 'year';
    const input = el('input', { id: 'income-input', inputmode: 'numeric', autocomplete: 'off', placeholder: period === 'month' ? '2,900' : '35,000', value: answers.income ? new Intl.NumberFormat('en-US').format(period === 'month' ? answers.income / 12 : answers.income) : '' });
    const per = el('span', { text: period === 'month' ? '/month' : '/year' });
    const feedback = el('p', { class: 'feedback', role: 'status' });
    const annual = () => { const n = parseMoney(input.value); return n == null ? null : period === 'month' ? n * 12 : n; };
    const update = () => {
      const n = annual();
      const at80 = limits ? lookup('HUD-MFI', 80, answers.householdSize) : null;
      if (n == null) { feedback.textContent = at80 ? `Many housing programs here serve a household of ${answers.householdSize} earning under about ${money(at80)} a year.` : ''; return; }
      const yearly = period === 'month' ? `That's about ${money(n)} a year. ` : '';
      feedback.textContent = at80
        ? `${yearly}${n <= at80 ? `That's under the ${money(at80)} limit many housing programs here use.` : `That's above the usual ${money(at80)} limit, but close numbers are worth checking and you'll still see what may fit.`}`
        : yearly;
    };
    input.addEventListener('input', update);
    const toggle = el('div', { class: 'pills', role: 'group', 'aria-label': 'How often' }, [['year', 'Per year'], ['month', 'Per month']].map(([v, label]) => {
      const b = pillButton(label, period === v, () => {
        period = v;
        answers.incomePeriod = v;
        per.textContent = v === 'month' ? '/month' : '/year';
        input.placeholder = v === 'month' ? '2,900' : '35,000';
        toggle.querySelectorAll('.pill').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
        update();
      });
      return b;
    }));
    parts.push(toggle, el('label', { class: 'field' }, [el('span', { text: '$' }), el('span', { class: 'sr', text: 'Household income before taxes' }), input, per]), feedback);
    parts.push(el('div', { class: 'row' }, [
      el('button', { type: 'button', class: 'primary', text: 'Continue', onclick: () => finishStep('income', annual()) }),
      el('button', { type: 'button', class: 'text-btn', text: "I'm not sure", onclick: () => finishStep('income', null) }),
    ]));
    ensureLimits().then(update).catch(() => {});
  }
  return toto(parts);
}

function intro() {
  if (profileRow) {
    return toto([p(nextStep(answers, done)
      ? `Welcome back${profileRow.first_name ? `, ${profileRow.first_name}` : ''}. Your profile is nearly done. Just a few more answers.`
      : `Welcome back${profileRow.first_name ? `, ${profileRow.first_name}` : ''}. Here is where things stand.`)]);
  }
  if (fromProfile.size && !nextStep(answers, done)) {
    return toto([p("Hi, I'm Toto. Here's what I found for these answers. Change any of them on your profile card.")]);
  }
  return toto([
    p("Hi, I'm Toto. Let's build your housing profile. Each answer narrows down which programs can help, and you can change any of them later."),
    p('Your answers are saved to your profile, so you only answer each one once.', 'hint'),
    el('p', { class: 'urgent' }, [el('strong', { text: 'Need a safe place tonight? ' }), el('a', { href: 'tel:211', text: 'Call 211' }), ' any time to reach local help.']),
  ]);
}

function announce(text) {
  const node = $('#status');
  node.textContent = '';
  setTimeout(() => { node.textContent = text; }, 50);
}

// The composer only appears once there is something to ask: while a question
// is open it would cover the answer buttons, and signed out it offers sign-in
// instead of a chat box that cannot answer.
function composerMode(complete) {
  const form = $('#composer');
  form.dataset.mode = !complete ? 'setup' : user ? 'chat' : 'signin';
  const host = $('#signin-cta');
  host.replaceChildren(
    el('p', { text: 'Want to ask Toto questions or get help with an application?' }),
    el('div', { class: 'row' }, [
      el('a', { class: 'primary', href: `../signup/?next=${encodeURIComponent(location.pathname)}`, text: 'Create a free account' }),
      el('a', { class: 'ghost', href: `../login/?next=${encodeURIComponent(location.pathname)}`, text: 'Sign in' }),
    ]),
  );
}

let renderSeq = 0;
function render({ focusQuestion = false } = {}) {
  const seq = ++renderSeq;
  const thread = $('#thread');
  const nodes = [intro()];
  const current = editing ? STEPS.find((s) => s.id === editing) : nextStep(answers, done);

  for (const step of stepsFor(answers)) {
    if (step === current) break;
    if (done.has(step.id) && !fromProfile.has(step.id)) nodes.push(youSaid(step));
  }
  if (current) {
    nodes.push(questionCard(current));
    // Answers after the one being changed stay visible below it.
    if (editing) {
      const after = stepsFor(answers).slice(stepsFor(answers).indexOf(current) + 1).filter((s) => done.has(s.id) && !fromProfile.has(s.id));
      nodes.push(...after.map(youSaid));
    }
  }
  thread.replaceChildren(...nodes);
  renderPass();
  renderSuggestions(!current);
  composerMode(!current);
  fresh = null;

  if (current) {
    if (current.id === 'circumstances' || current.id === 'county') tailorCircumstances(seq);
    if (focusQuestion) {
      announce(current.prompt(answers));
      const q = document.getElementById(`q-${current.id}`);
      q?.focus({ preventScroll: true });
      q?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    return;
  }
  const results = toto([p('Checking programs in your area…', 'pending')]);
  thread.append(results);
  showResults(results, seq);
  for (const turn of chatLog) thread.append(turn);
}

// Fewest questions: once the area and needs are known, re-rank the optional
// circumstance boxes by what they would change (matcher.questionImpact).
async function tailorCircumstances(seq) {
  if (!answers.areaIds.length) return;
  try {
    const { programs: list, proportionalStandards } = await programs();
    await ensureLimits().catch(() => {});
    ctx.impact = questionImpact(list, answers, lookup, proportionalStandards);
    if (seq !== renderSeq) return;
    const current = editing ? STEPS.find((s) => s.id === editing) : nextStep(answers, done);
    if (current?.id !== 'circumstances') return;
    const shown = circumstanceOptions(answers, ctx.impact).map(([k]) => k).join();
    const card = document.getElementById('q-circumstances')?.closest('.toto');
    if (card && card.dataset.shown !== shown) {
      const next = questionCard(current);
      next.dataset.shown = shown;
      card.replaceWith(next);
    }
  } catch { /* every box stays offered */ }
}

// --- Results --------------------------------------------------------------------
const ICONS = [[/utilit|energy|heat|electric/i, 'bolt'], [/rent|housing|shelter|home/i, 'rent'], [/veteran|survivor|legal/i, 'shield']];
const iconFor = (program) => ICONS.find(([re]) => re.test(`${program.category} ${program.program_name}`))?.[1] || 'key';
const resultsLink = () => `../${encodeShareHash(answers)}`;

function programItem(match, index = 0) {
  const { program } = match;
  const phone = program.contacts?.phone && PHONE_RE.test(program.contacts.phone) ? program.contacts.phone.split(';')[0].trim() : null;
  const raw = program.benefit_summary || program.max_benefit;
  // Research notes that reached the data ("CONFLICT ... read by research
  // agent") are not a benefit anyone can act on; the data fix is separate.
  const benefit = raw && /^\s*CONFLICT\b|research agent/i.test(raw) ? 'Amount varies. Confirm with the program.' : raw;
  let action;
  if (user) {
    action = el('button', { type: 'button', class: 'go go--primary', text: 'Help me apply', onclick: () => sendChat(`Help me apply for ${program.program_name}`) });
  } else if (phone) {
    action = el('a', { class: index === 0 ? 'go go--primary' : 'go', href: `tel:${(phone.match(PHONE_RE) || [phone])[0].replace(/[^\d+]/g, '')}`, text: 'Call', 'aria-label': `Call ${program.program_name}, ${phone}` });
  } else {
    action = el('a', { class: 'go', href: resultsLink(), text: 'Details' });
  }
  return el('li', { class: 'item' }, [
    el('span', { class: 'ico', 'aria-hidden': 'true' }, [icon(iconFor(program))]),
    el('div', {}, [
      el('h3', { text: program.program_name }),
      benefit ? el('p', { class: 'ben', text: benefit }) : null,
      el('span', { class: `tag tag--${match.verdict === 'likely' ? 'ok' : 'maybe'}`, text: match.verdict === 'likely' ? 'Likely match' : 'Worth checking' }),
    ]),
    action,
  ]);
}

const FOLLOW_UP = { crisis: 1, disability: 1, veteran: 1, senior: 1, children: 1, firstTimeBuyer: 1, utilityAccount: 1 };

async function showResults(host, seq) {
  let screening;
  try {
    const { programs: list, proportionalStandards } = await programs();
    await ensureLimits().catch(() => {});
    if (seq !== renderSeq) return;
    screening = screenAll(list, answers, lookup, proportionalStandards);
  } catch {
    host.replaceWith(toto([p("I couldn't load programs just now. Check your connection, then try again."),
      el('div', { class: 'row' }, [el('button', { type: 'button', class: 'primary', text: 'Try again', onclick: () => render() })])]));
    return;
  }
  const matches = screening.results;
  const likely = matches.filter((m) => m.verdict === 'likely').length;
  const body = [];
  if (!matches.length) {
    body.push(p('I did not find a clear program match in your area. Call 211 to talk to a person who knows local help, or change an answer above.'));
  } else {
    body.push(el('h2', { class: 'q', text: `${matches.length} program${matches.length === 1 ? '' : 's'} may help${likely ? `, ${likely} look${likely === 1 ? 's' : ''} like a strong match` : ''}` }));
    body.push(p('Start with these. Call before you visit, since openings change fast.', 'hint'));
  }
  const crisis = pickCrisisLine(matches);
  if (crisis) {
    const phone = crisis.program.contacts.phone.split(';')[0].trim();
    body.push(el('div', { class: 'sos' }, [
      icon('phone'),
      el('span', {}, [
        el('strong', { text: 'Need help right now? ' }),
        el('span', { text: crisis.program.program_name }),
      ]),
      el('span', { class: 'grow' }),
      el('a', { href: `tel:${(phone.match(PHONE_RE) || [phone])[0].replace(/[^\d+]/g, '')}`, text: `Call ${(phone.match(PHONE_RE) || [phone])[0]}` }),
    ]));
  }
  if (matches.length) {
    // Same pick as the results page's Best next steps: strong matches first.
    const strong = matches.filter((m) => m.verdict === 'likely');
    body.push(el('ul', { class: 'group' }, (strong.length ? strong : matches).slice(0, 3).map((m, i) => programItem(m, i))));
    body.push(el('p', { class: 'more' }, [
      matches.length > 3 ? el('a', { href: resultsLink(), text: `See all ${matches.length} programs` }) : null,
      matches.length > 3 ? ' with details and what to do next.' : null,
    ]));
  }
  if (seq !== renderSeq) return;
  host.replaceWith(toto(body));
  announce(matches.length ? `${matches.length} programs may help.` : 'No clear program match found.');

  // The one answer that would confirm the most programs, asked in place.
  const q = (screening.questions || []).find((x) => x.settles > 0 && !known.has(x.key) && (FOLLOW_UP[x.key] || (x.key === 'income' && !done.has('income'))));
  if (q) {
    const card = toto([
      p(`One more answer could confirm ${q.settles} program${q.settles === 1 ? '' : 's'}.`, 'hint'),
      el('p', { class: 'q', text: q.question }),
      q.key === 'income'
        ? el('div', { class: 'row' }, [el('button', { type: 'button', class: 'primary', text: 'Add my income', onclick: () => askAgain('income') })])
        : el('div', { class: 'pills' }, [
          pillButton('Yes', false, () => answerFollowUp(q.key, true)),
          pillButton('No', false, () => answerFollowUp(q.key, false)),
        ]),
    ]);
    $('#thread').insertBefore(card, $('#thread').children[[...$('#thread').children].findIndex((n) => n.querySelector?.('.group')) + 1] || null);
  }

  if (answers.help.includes('rental')) showRentals(seq);
}

// A follow-up answer is saved straight to its own profile field, "no" as
// well as "yes", so it is never asked again.
function answerFollowUp(key, yes) {
  answers.circumstances[key] = yes;
  known.add(key);
  const field = CIRCUMSTANCE_FIELDS[key];
  if (field) saveProfile({ [field]: yes }).catch(() => {});
  saveSession();
  render();
}

async function showRentals(seq) {
  let rows;
  try {
    const listings = await fetchListings({ url: HOUSING_API_URL, headers: HOUSING_API_HEADERS, state: answers.state, county: answers.county });
    const forCity = (city, st) => CITY_COUNTIES[String(st || '').toUpperCase()]?.[String(city).trim().toLowerCase()] || null;
    rows = screenListings(listings || [], answers, forCity);
  } catch {
    rows = null;
  }
  if (seq !== renderSeq) return;
  const thread = $('#thread');
  if (!rows) { thread.append(toto([p("Rental listings didn't load just now. Your programs above are unaffected.", 'hint')])); return; }
  if (!rows.length) { thread.append(toto([p('No rentals in the listings match your budget and size right now.')])); return; }
  const placed = rows.filter((r) => r.placed && r.listing.rent != null && !r.rentSuspect);
  const top = (placed.length ? placed : rows).slice(0, 4);
  const cap = answers.maxRent;
  thread.append(toto([
    p(`${rows.length} rental${rows.length === 1 ? '' : 's'} ${cap ? `are under your ${money(cap)} cap` : 'may fit'}. The closest fits:`),
    el('div', { class: 'rentals' }, top.map(({ listing }) => {
      const inner = [
        el('b', { text: listing.rent != null ? money(listing.rent) : 'Rent not listed' }),
        el('small', { text: [listing.bedrooms != null ? (listing.bedrooms === 0 ? 'Studio' : `${listing.bedrooms} bd`) : null, listing.city].filter(Boolean).join(', ') }),
        cap && listing.rent != null ? el('span', { class: 'under', text: `${money(cap - listing.rent)} under your cap` }) : null,
      ];
      return /^https:\/\//.test(listing.url || '')
        ? el('a', { class: 'rent', href: listing.url, target: '_blank', rel: 'noopener' }, inner)
        : el('div', { class: 'rent' }, inner);
    })),
    rows.length > top.length ? el('p', { class: 'more' }, [el('a', { href: resultsLink(), text: `See all ${rows.length} rentals` })]) : null,
  ]));
}

// --- Free-text chat ------------------------------------------------------------------
function renderSuggestions(complete) {
  const host = $('#sugg');
  host.replaceChildren();
  if (!complete) return;
  const ideas = ['What should I do first?'];
  if (answers.help.includes('utility')) ideas.push('Help with my heating bill');
  if (answers.help.includes('staying') || answers.circumstances.crisis) ideas.push("I'm behind on rent");
  if (answers.help.includes('rental')) ideas.push('How do waitlists work?');
  for (const text of ideas) host.append(el('button', { type: 'button', text, onclick: () => sendChat(text) }));
}

function appendTurn(node) {
  chatLog.push(node);
  $('#thread').append(node);
  node.scrollIntoView({ block: 'end', behavior: 'smooth' });
}

async function callAssistant(message) {
  const token = await getAccessToken();
  if (!token) throw new Error('Please sign in again.');
  const res = await fetch(`${SUPABASE_URL}/functions/v1/toto-assistant`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

function consentCard(retry) {
  const note = el('span', { class: 'hint', role: 'status' });
  const button = el('button', { type: 'button', class: 'primary', text: 'I agree' });
  button.addEventListener('click', async () => {
    button.disabled = true;
    const res = await authedFetch('profile_consent?on_conflict=user_id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: user.id, screening_and_forms: true, consented_at: new Date().toISOString() }),
    }).catch(() => null);
    if (!res?.ok) { button.disabled = false; note.textContent = 'Couldn’t save that. Please try again.'; return; }
    button.replaceWith(el('span', { class: 'agreed', text: 'You agreed. Thanks.' }));
    retry();
  });
  return el('div', { class: 'consent' }, [
    el('p', { text: 'Before we start: I use your profile answers to check programs and to fill in forms for you to review. Nothing is sent anywhere unless you approve it. Never type a Social Security, bank or card number here.' }),
    el('div', { class: 'row' }, [button, note]),
  ]);
}

async function sendChat(text, { retry = false } = {}) {
  const message = String(text || '').trim();
  if (!message) return;
  if (!retry) appendTurn(el('div', { class: 'you' }, [el('span', { text: message })]));
  if (!user) {
    appendTurn(toto([
      p('To chat with me and get applications filled in, sign in or create a free account. Your answers so far come with you.'),
      el('div', { class: 'row' }, [
        el('a', { class: 'primary', href: `../signup/?next=${encodeURIComponent(location.pathname)}`, text: 'Create an account' }),
        el('a', { class: 'ghost', href: `../login/?next=${encodeURIComponent(location.pathname)}`, text: 'Sign in' }),
      ]),
    ]));
    return;
  }
  const pending = toto([p('Toto is thinking…', 'pending')]);
  appendTurn(pending);
  try {
    await persist(true);
    const out = await callAssistant(message);
    const body = [p(out.reply || '')];
    if (out.needs_consent) body.push(consentCard(() => sendChat(message, { retry: true })));
    if (out.application) {
      body.push(el('div', { class: 'row' }, [el('a', { class: 'primary', href: '../assistant/', text: 'Review the form' })]));
    }
    const node = toto(body);
    pending.replaceWith(node);
    chatLog[chatLog.indexOf(pending)] = node;
  } catch (e) {
    const node = toto([p(e.message)]);
    pending.replaceWith(node);
    chatLog[chatLog.indexOf(pending)] = node;
  }
}

function wireComposer() {
  const form = $('#composer');
  const input = $('#msg');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value;
    input.value = '';
    // While the profile is being built, typed text answers nothing yet; Toto
    // says so rather than dropping it.
    if (nextStep(answers, done) && !editing) {
      appendTurn(el('div', { class: 'you' }, [el('span', { text: text.trim() })]));
      appendTurn(toto([p('Let’s finish your profile first, it only takes a minute. Then ask me anything.', 'hint')]));
      return;
    }
    sendChat(text);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
  });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(160, input.scrollHeight)}px`; });
}

// --- Saving to the profile ----------------------------------------------------------
let persistTimer = null;
function persist(now = false) {
  if (!user) return Promise.resolve();
  clearTimeout(persistTimer);
  const run = async () => {
    try {
      const patch = answersToProfile(answers);
      if (Object.keys(patch).length) profileRow = { ...(profileRow || {}), ...(await saveProfile(patch) || patch) };
    } catch { /* best effort: never interrupt the conversation */ }
  };
  if (now) return run();
  persistTimer = setTimeout(run, 400);
  return Promise.resolve();
}

// --- Boot ---------------------------------------------------------------------------
async function boot() {
  renderAccount();
  wireComposer();
  $('#strip').addEventListener('click', () => $('#pass-dialog').showModal());

  const shared = decodeShareHash(location.hash);
  if (shared) {
    answers = { ...blankAnswers(), ...shared };
    done = new Set(stepsFor(answers).map((s) => s.id));
    fromProfile = new Set(done);
    history.replaceState(null, '', location.pathname + location.search);
  } else if (user) {
    try {
      const profile = await Promise.race([loadProfile(), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 8000))]);
      if (profile) {
        profileRow = profile;
        answers = { ...blankAnswers(), ...profileToAnswers(profile) };
        // Never re-ask a saved answer (CLAUDE.md).
        done = new Set([...stepsSatisfiedBy(profile)].filter((id) => STEPS.some((s) => s.id === id)));
        fromProfile = new Set(done);
        known = knownCircumstances(profile);
      } else {
        loadSession();
      }
    } catch {
      loadSession();
    }
  } else {
    loadSession();
  }
  renderAccount();
  render();
}

boot();
