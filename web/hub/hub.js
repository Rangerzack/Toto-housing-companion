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
import { STATES, SUPABASE_URL, SUPABASE_ANON_KEY, HOUSING_API_URL, HOUSING_API_HEADERS, LISTINGS_REST_URL, CITY_COUNTIES } from '../config.js?v=__BUILD__';
import { screenAll, questionImpact } from '../matcher.js?v=__BUILD__';
import { fetchProgramCatalogue, fetchLimitRows, lookupLimit } from '../data-api.js?v=__BUILD__';
import { fetchAreaListings, screenListings, nearbyCounties, areaCities, includesNearby } from '../housing.js?v=__BUILD__';
import { actionCard } from '../action-cards.js?v=__BUILD__';
import { currentUser, signOut, getAccessToken, authedFetch } from '../auth.js?v=__BUILD__';
import { loadProfile, saveProfile, profileToAnswers, answersToProfile, stepsSatisfiedBy, loadSaved, saveOpportunity, unsaveOpportunity } from '../profile.js?v=__BUILD__';
import { planLines, currentLine, lineCount, readPlan, writePlan, choicesFor, isChosen, toggleChoice, planProgress } from './plan.js?v=__BUILD__';
import { CIRCUMSTANCE_FIELDS, knownCircumstances, inferFromProfile } from './flow.js?v=__BUILD__';
import { encodeShareHash, decodeShareHash } from '../share-hash.js?v=__BUILD__';
import { pickCrisisLine, phoneLink } from '../crisis.js?v=__BUILD__';
import { el, $ } from '../account-ui.js?v=__BUILD__';
import { plainProgramText } from '../plain-text.js?v=__BUILD__';
import { understand, placeFromProfile, readEverything, YES, NO } from './understand.js?v=__BUILD__';
import { STEPS, blankAnswers, nextStep, applyAnswer, progress, stepsFor, circumstanceOptions, parseMoney } from './flow.js?v=__BUILD__';

const ctx = { states: STATES, impact: null };
// The circumstance step never offers what is already known (ctx.skip).
Object.defineProperty(ctx, 'skip', { get: () => known });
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
let placeNote = null;
let returning = false; // a profile existed when the page opened
let afterNote = null; // { step, say }: what else a place answer told Toto // said once when the area came from the saved home city
let fresh = null; // the pass line that just changed, for its one animation
let profileRow = null; // set when signed in and a profile exists
let catalogue = null;
let limits = null;
let limitsKey = '';
let chatLog = []; // free-text turns after the profile is complete
// Guest mode (zack, 2026-12-20): anyone can set up and see real matches.
// Without an account nothing leaves the device: answers and the plan stay in
// this tab's sessionStorage, and an account is asked for only to keep them,
// chat with the assistant, sign or apply.
const user = currentUser();
const saveToProfile = (patch) => (user ? saveProfile(patch) : Promise.resolve(null));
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
      el('p', { text: user ? 'Your answers are saved to your profile, so Toto never asks them twice.' : 'Without an account, your answers stay on this device and are cleared when you close this tab.' }),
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
  // A step answered by an earlier sentence shows what was taken from it.
  return el('div', { class: 'you', 'data-step': step.id }, [
    el('span', { text: said[step.id] || `${step.field}: ${step.label(answers, ctx) || ''}` }),
    el('button', { type: 'button', class: 'you__change', text: 'Change', 'aria-label': `Change: ${step.field}`, onclick: () => askAgain(step.id) }),
  ]);
}

function askAgain(stepId) {
  editing = stepId;
  fromProfile.delete(stepId);
  heard.delete(stepId);
  render({ focusQuestion: true });
}

function finishStep(stepId, value) {
  rentalRows = undefined;
  // Circumstances said earlier ("my 2 kids") stay ticked.
  const earlier = stepId === 'circumstances' ? Object.keys(answers.circumstances).filter((k) => answers.circumstances[k]) : [];
  const offered = stepId === 'circumstances' ? circumstanceOptions(answers, ctx.impact, ctx.skip).map(([k]) => k) : [];
  applyAnswer(answers, stepId, stepId === 'circumstances' ? [...new Set([...earlier, ...value])] : value, ctx);
  done.add(stepId);
  if (stepId === 'circumstances') {
    // Everything offered and left unticked is a "no" worth keeping.
    const patch = {};
    for (const [key, field] of Object.entries(CIRCUMSTANCE_FIELDS)) patch[field] = Boolean(answers.circumstances[key]);
    // Everything offered was answered, so no follow-up asks it again.
    for (const key of [...offered, ...Object.keys(CIRCUMSTANCE_FIELDS)]) known.add(key);
    // "No children" is only a no when the question was actually offered.
    if (offered.includes('children') && !answers.circumstances.children && profileRow?.children_count == null) patch.children_count = 0;
    saveToProfile(patch).catch(() => {});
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

// Setup is a conversation (zack, 2026-12-19: "all questions should be a
// conversation flow not multiple choice"): Toto asks, the person types in
// the composer, understand.js reads it on the device.
const said = {};
const notes = {};
const heard = new Set(); // steps answered by an earlier sentence: no bubble of their own // stepId -> what Toto took from that answer ("Got it: 3 people") // stepId -> the person's own words, shown back in their bubble
let retry = null;
let pendingFollowUp = null; // a yes/no question asked after results // { text, say } when Toto couldn't read the last answer

function questionCard(step) {
  const parts = [el('p', { class: 'q', id: `q-${step.id}`, text: step.prompt(answers, ctx), tabindex: '-1' })];
  if (step.hint) parts.push(p(step.hint, 'hint'));
  if (editing) parts.unshift(p('Sure, tell me again.', 'hint'));
  return toto(parts);
}

function placeholderFor(step) {
  return step?.example || 'Ask Toto anything';
}

function takeAnswer(text) {
  const step = editing ? STEPS.find((x) => x.id === editing) : nextStep(answers, done);
  if (!step) return false;
  const got = understand(step.id, text, { ...ctx, cityCounties: CITY_COUNTIES, answers });
  // Apply this answer first: whether rent-or-own or the rent question apply
  // depends on the needs just given.
  if (got.ok && step.id === 'help') applyAnswer(answers, 'help', got.value, ctx);
  if (got.ok && (step.id === 'state' || step.id === 'county')) {
    if (got.value.state) applyAnswer(answers, 'state', got.value.state, ctx);
    if (got.value.counties.length) applyAnswer(answers, 'county', got.value.counties, ctx);
  }
  const took = takeExtras(text, got.ok ? step.id : null);
  const gotIt = took.length ? `Got it: ${listOf(took)}.` : '';
  if (!got.ok && took.length) {
    // Not an answer to this question, but it answered others: keep those
    // and ask this one again, without the AI.
    retry = { text, say: `${gotIt} ${got.say || ''}`.trim() };
    saveSession();
    persist();
    render();
    announce(retry.say);
    return true;
  }
  if (!got.ok) {
    // A clarifying question ("Oregon or Minnesota?") is Toto's to ask; for
    // anything else it couldn't read, the AI reads it (zack chose "on the
    // device, AI only if stuck").
    // Short answers it can't read ("help", "food") get Toto's own question
    // back; only a real sentence is worth the AI's time.
    if (got.ambiguous || got.clarify || text.trim().split(/\s+/).length <= 3) {
      retry = { text, say: got.say };
      render();
      announce(got.say);
      return true;
    }
    askAiToRead(step, text, got.say);
    return true;
  }
  retry = null;
  if (step.id === 'state' || step.id === 'county') {
    if (got.value.state) applyAnswer(answers, 'state', got.value.state, ctx);
    if (got.value.counties.length) applyAnswer(answers, 'county', got.value.counties, ctx);
    for (const id of got.alsoDone) { done.add(id); said[id] = text; }
    fresh = got.value.counties.length ? 'county' : 'state';
    editing = null;
    if (gotIt) notes[got.value.counties.length ? 'county' : 'state'] = gotIt;
    saveSession();
    persist();
    render({ focusQuestion: true });
    return true;
  }
  if (step.id === 'income' && got.period) answers.incomePeriod = got.period === 'month' ? 'month' : 'year';
  // "1200" to the rent question keeps a bedroom count said earlier.
  if (step.id === 'bedrooms' && got.value.bedrooms === 'any' && answers.bedrooms && answers.bedrooms !== 'any') got.value.bedrooms = answers.bedrooms;
  if (gotIt) got.say = [got.say, gotIt].filter(Boolean).join(' ');
  said[step.id] = text;
  // Say how it was read ("about $30,000 a year") and what else was taken,
  // so a wrong guess is caught right away; their bubble keeps Change.
  if (got.say) notes[step.id] = got.say; else delete notes[step.id];
  finishStep(step.id, got.value);
  return true;
}

function intro() {
  if (returning) {
    const parts = [p(nextStep(answers, done)
      ? `Welcome back${profileRow.first_name ? `, ${profileRow.first_name}` : ''}. Your profile is nearly done. Just a few more answers.`
      : `Welcome back${profileRow.first_name ? `, ${profileRow.first_name}` : ''}. Here is where things stand.`)];
    if (placeNote) parts.push(p(placeNote, 'hint'));
    return toto(parts);
  }
  if (fromProfile.size && !nextStep(answers, done)) {
    return toto([p("Hi, I'm Toto. Here's what I found for these answers. Change any of them on your profile card.")]);
  }
  return toto([
    p("Hi, I'm Toto. Let's build your housing profile. Each answer narrows down which programs can help, and you can change any of them later."),
    p(user ? 'Your answers are saved to your profile, so you only answer each one once.' : 'No account needed. Your answers stay on this device until you close this tab.', 'hint'),
    quickActions(),
    el('p', { class: 'urgent' }, [el('strong', { text: 'Need a safe place tonight? ' }), el('a', { href: 'tel:211', text: 'Call 211' }), ' any time to reach local help.']),
  ]);
}

// Home quick actions (phase 2): one tap says what you need, read exactly as
// if typed, so it also answers "What are you looking for?" wherever it is
// asked. Gone once that need is known.
const QUICK_ACTIONS = [
  ['Find housing', 'I need to find a place to rent'],
  ['Stay in my home', 'I need help to keep my home'],
  ['Pay my bills', 'I need help paying my utility bills'],
  ['Buy a home', 'I want to buy a home'],
];
function quickActions() {
  if (done.has('help') || answers.help.length) return null;
  return el('div', { class: 'quick', role: 'group', 'aria-label': 'What do you need help with?' },
    QUICK_ACTIONS.map(([label, phrase]) => el('button', {
      type: 'button', class: 'quick__btn', text: label,
      onclick: () => { if (!takeAnswer(phrase)) sendChat(phrase); },
    })));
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
  form.dataset.mode = 'chat';
  const step = editing ? STEPS.find((x) => x.id === editing) : nextStep(answers, done);
  $('#msg').placeholder = complete && !pendingFollowUp ? 'Ask Toto anything' : pendingFollowUp && complete ? 'Type yes or no, or ask Toto anything' : placeholderFor(step);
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
function render({ focusQuestion = false, focusNeed = false } = {}) {
  if (focusNeed) focusNeedNext = true;
  const seq = ++renderSeq;
  const thread = $('#thread');
  const nodes = [intro()];
  // Nothing left to ask in the circumstances step: everything is known.
  if (!editing && nextStep(answers, done)?.id === 'circumstances' && !circumstanceOptions(answers, ctx.impact, ctx.skip).length) {
    done.add('circumstances');
    persist();
  }
  const current = editing ? STEPS.find((s) => s.id === editing) : nextStep(answers, done);

  for (const step of stepsFor(answers)) {
    if (step === current) break;
    // One sentence that answered both where-questions is one bubble.
    if (step.id === 'county' && said.county && said.county === said.state && done.has('state') && !fromProfile.has('state')) {
      if (notes.county) nodes.push(toto([p(notes.county, 'hint')]));
      continue;
    }
    if (done.has(step.id) && !fromProfile.has(step.id) && !heard.has(step.id)) {
      nodes.push(youSaid(step));
      if (notes[step.id]) nodes.push(toto([p(notes[step.id], 'hint')]));
    }
  }
  if (current) {
    nodes.push(questionCard(current));
    if (retry) {
      nodes.push(el('div', { class: 'you' }, [el('span', { text: retry.text })]));
      nodes.push(toto([p(retry.say)]));
    }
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
      $('#msg').focus({ preventScroll: true });
      q?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    return;
  }
  const results = toto([
    p('Checking programs in your area…', 'pending'),
    skeleton(3, 'plan'),
  ]);
  results.setAttribute('aria-busy', 'true');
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
// The full results open in the screener. The answers travel in this tab's
// sessionStorage, never in the URL: a URL with income and circumstances ends
// up in browser history, sync and server logs.
const resultsLink = () => '../';
function handOffAnswers() {
  try {
    const handed = decodeShareHash(encodeShareHash(answers));
    if (handed) sessionStorage.setItem('toto-answers', JSON.stringify({ answers: { ...handed, nearby: includesNearby(answers) }, step: 'results' }));
  } catch {
    /* storage blocked: the screener simply starts at its first question */
  }
}
const resultsAnchor = (props) => el('a', { ...props, href: resultsLink(), onclick: handOffAnswers });

function programItem(match, index = 0) {
  const { program } = match;
  const phone = phoneLink(program.contacts?.phone);
  const benefit = plainProgramText(program.benefit_summary || program.max_benefit);
  let action;
  if (user) {
    action = el('button', { type: 'button', class: 'go go--primary', text: 'Help me apply', onclick: () => sendChat(`Help me apply for ${program.program_name}`) });
  } else if (phone) {
    action = el('a', { class: index === 0 ? 'go go--primary' : 'go', href: phone.href, text: 'Call', 'aria-label': `Call ${program.program_name}, ${phone.display}` });
  } else {
    action = resultsAnchor({ class: 'go', text: 'Details' });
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

// --- The plan ------------------------------------------------------------------------
// Results are a plan built one need at a time (zack, 2026-12-20): a short
// list with one line per need, and below it only the need being worked on,
// with its best three options. Adding one to the plan (saved to the account's
// saved list) or skipping moves Toto to the next need.
let plan = readPlan();
let planSynced = false;
let rentalRows; // undefined: not loaded; null: feed failed; []: none fit
let rentalListings = null; // the raw feed, kept so "Include nearby" re-screens without refetching
const forCity = (city, st) => CITY_COUNTIES[String(st || '').toUpperCase()]?.[String(city).trim().toLowerCase()] || null;

function loadPlan() {
  plan = readPlan();
  // "Work on this with Toto" from the My plan page opens that need.
  const need = new URLSearchParams(location.search).get('need');
  if (need) {
    plan.focus = need;
    focusNeedNext = true;
    history.replaceState(null, '', location.pathname);
  }
}
const savePlan = () => writePlan(plan);

// What the person saved before (this visit or another) fills the plan.
async function syncPlanFromSaved(lines) {
  if (planSynced || !user) return;
  planSynced = true;
  try {
    const saved = await loadSaved();
    const ids = new Set(saved.filter((r) => r.kind === 'program').map((r) => r.program_id));
    for (const line of lines) {
      if (line.id === 'rentals') continue;
      for (const hit of line.items.filter((m) => ids.has(m.program.program_id))) {
        if (!isChosen(plan, line.id, hit.program.program_id)) toggleChoice(plan, line.id, { kind: 'program', id: hit.program.program_id, name: hit.program.program_name });
      }
    }
    if (lines.some((l) => l.id === 'rentals')) {
      for (const listing of saved.filter((r) => r.kind === 'listing' && r.snapshot && r.snapshot.kind !== 'affordable')) {
        if (!isChosen(plan, 'rentals', listing.listing_id)) toggleChoice(plan, 'rentals', { kind: 'listing', id: listing.listing_id, name: rentalName(listing.snapshot), snapshot: listing.snapshot });
      }
    }
    savePlan();
  } catch { /* the plan just starts empty */ }
}

const rentalName = (l) => [l.rent != null ? money(l.rent) : null, l.bedrooms != null ? (l.bedrooms === 0 ? 'studio' : `${l.bedrooms} bd`) : null, l.city].filter(Boolean).join(', ');

// Adding keeps Toto on this need, so a second option can go in too (the
// design team's call, 2026-12-20); "Next need" moves on.
function choose(line, ref) {
  const added = toggleChoice(plan, line.id, ref);
  plan.focus = line.id;
  savePlan();
  if (user) (added ? saveOpportunity({ kind: ref.kind, id: ref.id, snapshot: ref.snapshot }) : unsaveOpportunity({ kind: ref.kind, id: ref.id })).catch(() => {});
  announce(added ? `Added to your plan: ${ref.name}.` : `Taken out of your plan: ${ref.name}.`);
  render();
}
function nextNeed() {
  plan.focus = null;
  render({ focusNeed: true });
}
function skip(line) {
  plan.skipped.add(line.id);
  delete plan.chosen[line.id];
  plan.focus = null;
  savePlan();
  render({ focusNeed: true });
}
function openLine(id) {
  plan.focus = id;
  render({ focusNeed: true });
}

/** Placeholder shapes while a section loads; hidden from screen readers (the text beside it speaks). */
function skeleton(count, kind) {
  return el('div', { class: `skel skel--${kind}`, 'aria-hidden': 'true' }, Array.from({ length: count }, () => el('span', { class: 'skel__row' })));
}

let lastLines = [];
let planScrolled = false;
let focusNeedNext = false;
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
  const lines = planLines(matches, answers);
  lastLines = lines;
  await syncPlanFromSaved(lines);
  if (answers.help.includes('rental') && rentalRows === undefined && !rentalsLoading) loadRentals();
  if (seq !== renderSeq) return;

  const focus = plan.focus && lines.find((l) => l.id === plan.focus);
  const current = focus || currentLine(lines, plan.chosen, plan.skipped);
  const body = [];
  if (!lines.length) {
    body.push(p('I did not find a clear program match in your area. Call 211 to talk to a person who knows local help, or change an answer above.'));
  } else {
    body.push(el('h2', { class: 'q', text: current ? 'Your housing plan' : 'Your plan is ready' }));
    body.push(p(current
      ? `We'll go one need at a time. Add the options you want to work on, or skip a need for now.`
      : 'Every need has a choice or is skipped for now. See it all on one page, or keep working on it here.', 'hint'));
  }
  const crisis = pickCrisisLine(matches, answers);
  if (crisis) {
    const phone = phoneLink(crisis.program.contacts.phone);
    body.push(el('div', { class: 'sos' }, [
      icon('phone'),
      el('span', {}, [
        el('strong', { text: 'Need help right now? ' }),
        el('span', { text: crisis.program.program_name }),
      ]),
      el('span', { class: 'grow' }),
      el('a', { href: phone.href, text: `Call ${phone.display}` }),
    ]));
  }
  if (lines.length) body.push(planList(lines, current));
  if (lines.length && !current) {
    // The plan lives on its own page (zack chose "A. Plan page of its own",
    // 2026-12-20): the chat offers it, or more work here.
    body.push(el('div', { class: 'ready row' }, [
      el('a', { class: 'primary', href: '../plan/', text: 'See my plan' }),
      el('button', { type: 'button', class: 'ghost', text: 'Keep working with Toto', onclick: () => { $('#msg')?.focus(); announce('Ask Toto anything, or tap a need to change it.'); } }),
    ]));
  }
  host.replaceWith(toto(body));
  if (current) $('#thread').append(needBlock(current, lines));
  renderTray(lines);
  if (location.hash === '#plan' && !planScrolled) { planScrolled = true; $('#plan')?.scrollIntoView({ block: 'start' }); }
  if (focusNeedNext) {
    focusNeedNext = false;
    ($('#need-heading') || $('#thread .plan'))?.focus?.();
    ($('#need-heading') || $('#thread .plan'))?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  announce(current ? `Your plan: ${current.label}.` : 'Your plan is ready.');

  // The one answer that would confirm the most programs, asked in place.
  const q = (screening.questions || []).find((x) => x.settles > 0 && !known.has(x.key) && (FOLLOW_UP[x.key] || (x.key === 'income' && !done.has('income'))));
  pendingFollowUp = q && q.key !== 'income' ? q.key : null;
  if (q && q.key === 'income') { done.delete('income'); }
  if (q) {
    $('#thread').append(toto([
      p(`One more answer could confirm ${q.settles} program${q.settles === 1 ? '' : 's'}.`, 'hint'),
      el('p', { class: 'q', text: q.question }),
      p(q.key === 'income' ? 'Tell me roughly what your household makes, or say "not sure".' : 'Just type yes or no.', 'hint'),
    ]));
  }
}

function planList(lines, current) {
  return el('ol', { class: 'plan', id: 'plan' }, lines.map((line, i) => {
    const picks = choicesFor(plan, line.id);
    const chosen = picks.length > 0;
    const skipped = plan.skipped.has(line.id);
    const now = current && current.id === line.id;
    const state = now ? 'now' : chosen ? 'done' : skipped ? 'skipped' : 'todo';
    const sub = now ? (chosen ? `${picks.length} in your plan. Working on this now` : 'Working on this now') : chosen ? (picks.length > 1 ? `${picks[0].name} and ${picks.length - 1} more` : picks[0].name) : skipped ? 'Skipped for now' : lineCount(line, line.id === 'rentals' ? rentalRows?.length ?? null : null);
    return el('li', { class: `plan__line plan__line--${state}` }, [
      el('button', { type: 'button', 'aria-current': now ? 'step' : null, onclick: () => openLine(line.id) }, [
        el('span', { class: 'plan__mark', 'aria-hidden': 'true', text: chosen ? '✓' : String(i + 1) }),
        el('span', { class: 'plan__text' }, [el('strong', { text: line.label }), sub ? el('small', { text: sub }) : null]),
        el('span', { class: 'plan__go', 'aria-hidden': 'true', text: '›' }),
      ]),
    ]);
  }));
}

function needBlock(line, lines) {
  const first = lines.findIndex((l) => l.id === line.id) === 0 && !Object.keys(plan.chosen).length && !plan.skipped.size && !plan.focus;
  const heading = el('h3', { class: 'q need', id: 'need-heading', tabindex: '-1', text: `${first ? "Let's start with" : 'Next:'} ${line.label.charAt(0).toLowerCase()}${line.label.slice(1)}` });
  if (line.id === 'rentals') return toto([heading, ...rentalsBody(line)]);
  const items = line.items.slice(0, 3);
  return toto([
    heading,
    p(line.strong ? `${line.strong === 1 ? 'This one looks' : 'These look'} like a strong match.` : 'These may help. Each one checks your details when you call or apply.', 'hint'),
    el('ul', { class: 'group' }, items.map((m, i) => planItem(m, i, line))),
    needFoot(line, line.items.length > 3 ? resultsAnchor({ text: `See all ${line.items.length}` }) : null),
  ]);
}

// Under each need: "Next need" once something is in the plan, else "Skip for now".
function needFoot(line, more) {
  const has = choicesFor(plan, line.id).length > 0;
  return el('div', { class: 'need__foot' }, [
    has
      ? el('button', { type: 'button', class: 'go go--primary', text: 'Next need', onclick: nextNeed })
      : el('button', { type: 'button', class: 'go', text: 'Skip for now', onclick: () => skip(line) }),
    more,
  ]);
}

function planItem(match, index, line) {
  const { program } = match;
  const benefit = plainProgramText(program.benefit_summary || program.max_benefit);
  const inPlan = isChosen(plan, line.id, program.program_id);
  return el('li', { class: 'item' }, [
    el('span', { class: 'ico', 'aria-hidden': 'true' }, [icon(iconFor(program))]),
    el('div', {}, [
      el('h3', { text: program.program_name }),
      benefit ? el('p', { class: 'ben', text: benefit }) : null,
      el('span', { class: `tag tag--${match.verdict === 'likely' ? 'ok' : 'maybe'}`, text: match.verdict === 'likely' ? 'Likely match' : 'Worth checking' }),
    ]),
    el('button', {
      type: 'button',
      class: `go${index === 0 || inPlan ? ' go--primary' : ''}`,
      'aria-pressed': inPlan ? 'true' : 'false',
      text: inPlan ? 'In your plan' : 'Add to plan',
      'aria-label': inPlan ? `${program.program_name} is in your plan` : `Add ${program.program_name} to your plan`,
      onclick: () => choose(line, { kind: 'program', id: program.program_id, name: program.program_name }),
    }),
  ]);
}

// A follow-up answer is saved straight to its own profile field, "no" as
// well as "yes", so it is never asked again.
function answerFollowUp(key, yes) {
  pendingFollowUp = null;
  answers.circumstances[key] = yes;
  known.add(key);
  const field = CIRCUMSTANCE_FIELDS[key];
  if (field) saveToProfile({ [field]: yes }).catch(() => {});
  saveSession();
  render();
}

// The AI fallback for setup: the assistant's update_profile tool saves what
// it understood, then the hub re-reads the profile, so the AI never becomes a
// second way of building answers - the profile stays the one source.
const AI_FIELDS = {
  state: (r) => r.state, county: (r) => (r.preferred_counties || []).length || null, help: (r) => (r.support_needs || []).length || null,
  situation: (r) => r.housing_status, bedrooms: (r) => r.bedrooms_needed ?? r.desired_rent, household: (r) => r.household_size,
  income: (r) => r.annual_income, circumstances: () => true,
};
async function askAiToRead(step, text, fallbackSay) {
  // The assistant needs an account; a guest gets Toto's own follow-up instead.
  if (!user) { retry = { text, say: fallbackSay }; render(); announce(fallbackSay); return; }
  retry = { text, say: 'One moment…' };
  render();
  const before = profileRow ? AI_FIELDS[step.id](profileRow) : null;
  try {
    const knownNow = stepsFor(answers).filter((x) => done.has(x.id) && x.id !== step.id).map((x) => `${x.field}: ${x.label(answers, ctx)}`);
    const out = await callAssistant(`I'm setting up my profile. Toto asked: "${step.prompt(answers, ctx)}" My answer: "${text}". Save everything this answer tells you to my profile, then briefly confirm what you saved. My profile already has ${knownNow.length ? knownNow.join('; ') : 'nothing yet'}: never ask me about any of that. Only if this answer can't be saved at all, ask me one short question about "${step.field}".`);
    // Private answers come back as cards to tap, never saved by the AI.
    const cards = (out.actions || []).map((a) => actionCard(a, { onDone: afterAction })).filter(Boolean);
    if (cards.length) setTimeout(() => appendTurn(toto([p('If you want, I can keep this too:'), ...cards])), 0);
    const profile = await loadProfile();
    const after = profile ? AI_FIELDS[step.id](profile) : null;
    if (profile && after != null && (after !== before || step.id === 'circumstances')) {
      profileRow = profile;
      // Take only this step's answer from the saved row; the rest of the
      // conversation's answers stay as the person gave them.
      const fromRow = profileToAnswers(profile);
      const TAKE = {
        state: ['state', 'statewideAreaId', 'counties', 'areaIds', 'county', 'areaId'], county: ['counties', 'areaIds', 'county', 'areaId'],
        help: ['help'], situation: ['situation'], bedrooms: ['bedrooms', 'maxRent'], household: ['householdSize'], income: ['income', 'incomePeriod'],
      };
      for (const key of TAKE[step.id] || []) answers[key] = fromRow[key];
      if (step.id === 'circumstances') {
        for (const [k, v] of Object.entries(fromRow.circumstances)) if (v) answers.circumstances[k] = true;
      }
      known = knownCircumstances(profile);
      done.add(step.id);
      if (step.id === 'state' && profile.preferred_counties?.length) done.add('county');
      said[step.id] = text;
      retry = null;
      editing = null;
      fresh = step.id;
      saveSession();
      render({ focusQuestion: true });
      return;
    }
    retry = { text, say: out.reply || fallbackSay };
  } catch {
    retry = { text, say: fallbackSay };
  }
  render();
  announce(retry.say);
}

let rentalsLoading = false;
async function loadRentals() {
  rentalsLoading = true;
  const seq = renderSeq;
  let rows = null;
  try {
    rentalListings = await fetchAreaListings({ restUrl: LISTINGS_REST_URL, url: HOUSING_API_URL, headers: HOUSING_API_HEADERS, state: answers.state, county: answers.county, cities: areaCities(answers.state, answers.counties || [], CITY_COUNTIES, { nearby: includesNearby(answers) }) });
    rows = screenListings(rentalListings || [], answers, forCity);
  } catch {
    rows = null;
  }
  rentalRows = rows;
  rentalsLoading = false;
  // Only redraw if nothing else has redrawn in the meantime and the
  // listings change what is on screen.
  if (seq === renderSeq) render();
}

// Own county by default; the wider region only when asked (zack, 2026-12-20).
function nearbySwitch() {
  const nearby = nearbyCounties(answers.state, answers.counties || []);
  if (!nearby.length || !rentalListings) return null;
  const input = el('input', { type: 'checkbox', id: 'rentals-nearby' });
  input.checked = includesNearby(answers);
  input.addEventListener('change', () => {
    answers.nearby = input.checked;
    // The nearby counties' cities are read only when asked for.
    loadRentals().then(() => $('#rentals-nearby')?.focus());
  });
  return el('label', { class: 'nearby', for: 'rentals-nearby' }, [input, el('span', { text: `Include nearby counties (${nearby.join(', ')})` })]);
}

function rentalsBody(line) {
  const body = rentalsContent(line);
  const toggle = nearbySwitch();
  if (toggle) body.splice(Math.min(1, body.length), 0, toggle);
  return body;
}

function rentalsContent(line) {
  if (rentalRows === undefined || rentalsLoading) return [p('Looking up rentals…', 'hint'), skeleton(2, 'rent')];
  if (!rentalRows) return [p("Rental listings didn't load just now. Your programs are unaffected.", 'hint'), el('div', { class: 'need__foot' }, [el('button', { type: 'button', class: 'go', text: 'Skip for now', onclick: () => skip(line) })])];
  if (!rentalRows.length) return [p('No rentals in the listings match your budget and size right now.'), el('div', { class: 'need__foot' }, [el('button', { type: 'button', class: 'go', text: 'Skip for now', onclick: () => skip(line) })])];
  const placed = rentalRows.filter((r) => r.placed && r.listing.rent != null && !r.rentSuspect);
  const top = (placed.length ? placed : rentalRows).slice(0, 4);
  const cap = answers.maxRent;
  return [
    p(`${rentalRows.length} rental${rentalRows.length === 1 ? '' : 's'} ${cap ? `are under your ${money(cap)} cap` : 'may fit'}. Save the one you want to call about first. Listings change fast.`, 'hint'),
    el('div', { class: 'rentals' }, top.map(({ listing }) => {
      const inPlan = isChosen(plan, 'rentals', listing.id);
      return el('div', { class: 'rent' }, [
        el('b', { text: listing.rent != null ? money(listing.rent) : 'Rent not listed' }),
        el('small', { text: [listing.bedrooms != null ? (listing.bedrooms === 0 ? 'Studio' : `${listing.bedrooms} bd`) : null, listing.city].filter(Boolean).join(', ') }),
        cap && listing.rent != null ? el('span', { class: 'under', text: `${money(cap - listing.rent)} under your cap` }) : null,
        el('span', { class: 'rent__acts' }, [
          el('button', {
            type: 'button', class: `go${inPlan ? ' go--primary' : ''}`, 'aria-pressed': inPlan ? 'true' : 'false', text: inPlan ? 'In your plan' : 'Add to plan',
            onclick: () => choose(line, { kind: 'listing', id: String(listing.id), name: rentalName(listing), snapshot: listing }),
          }),
          /^https:\/\//.test(listing.url || '') ? el('a', { href: listing.url, target: '_blank', rel: 'noopener', text: 'View listing' }) : null,
        ]),
      ]);
    })),
    needFoot(line, rentalRows.length > top.length ? resultsAnchor({ text: `See all ${rentalRows.length} rentals` }) : null),
  ];
}

// --- Free-text chat ------------------------------------------------------------------
// The plan tray above the composer: where the plan stands, one tap to its page.
function renderTray(lines) {
  const host = $('#tray');
  if (!host) return;
  const [decided, total] = planProgress(lines, plan);
  const picks = Object.values(plan.chosen).reduce((n, list) => n + list.length, 0);
  if (!total || (!picks && !plan.skipped.size)) { host.replaceChildren(); return; }
  host.replaceChildren(
    el('span', { class: 'tray__text' }, [el('strong', { text: 'Your plan' }), ` ${decided} of ${total} needs done`]),
    el('a', { class: 'tray__go', href: '../plan/', text: 'See plan' }),
  );
}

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

// A card the person tapped in the chat: the write is done (web/action-cards.js);
// keep the page in step with it.
const FIELD_TO_CIRCUMSTANCE = { ...Object.fromEntries(Object.entries(CIRCUMSTANCE_FIELDS).map(([k, f]) => [f, k])), at_risk_of_homelessness: 'crisis' };
function afterAction(action) {
  if (action.type === 'profile') {
    for (const [field, value] of Object.entries(action.fields || {})) {
      const key = FIELD_TO_CIRCUMSTANCE[field];
      if (key) { answers.circumstances[key] = value === true; known.add(key); }
    }
    persist();
    render();
  } else if (action.type === 'plan_add') {
    const line = lastLines.find((l) => l.items.some((m) => m.program.program_id === action.program_id));
    if (line && !isChosen(plan, line.id, action.program_id)) {
      toggleChoice(plan, line.id, { kind: 'program', id: action.program_id, name: action.program_name });
      savePlan();
      render();
    }
  } else {
    plan = readPlan(); // the status was written to the tab's plan by the card
  }
}

async function callAssistant(message) {
  const token = await getAccessToken();
  if (!token) throw new Error('Please sign in again.');
  const res = await fetch(`${SUPABASE_URL}/functions/v1/toto-assistant`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message, local_date: localDay() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

function localDay() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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
    for (const action of out.actions || []) body.push(actionCard(action, { onDone: afterAction }));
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
    if (!text.trim()) return;
    // While the profile is being built, what they type answers the question.
    if ((nextStep(answers, done) || editing) && takeAnswer(text)) return;
    if (pendingFollowUp && (YES.test(text.trim()) || NO.test(text.trim()))) {
      const key = pendingFollowUp;
      appendTurn(el('div', { class: 'you' }, [el('span', { text: text.trim() })]));
      answerFollowUp(key, YES.test(text.trim()));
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
      // Only what has actually been answered: the blank answers' defaults
      // (household of 1) must never be saved as if the person said so.
      const patch = answersToProfile(answers);
      const STEP_KEYS = {
        state: ['state'], county: ['preferred_counties'], help: ['support_needs', 'housing_status'], situation: ['housing_status'],
        bedrooms: ['bedrooms_needed', 'bathrooms_needed', 'desired_rent'], household: ['household_size'], income: ['annual_income', 'income_period'],
        circumstances: ['is_veteran', 'has_disability', 'is_first_time_buyer', 'has_utility_account', 'in_crisis'],
      };
      const allowed = new Set([...done].flatMap((id) => STEP_KEYS[id] || []));
      for (const key of Object.keys(patch)) if (!allowed.has(key)) delete patch[key];
      if (Object.keys(patch).length) profileRow = { ...(profileRow || {}), ...(await saveProfile(patch) || patch) };
    } catch { /* best effort: never interrupt the conversation */ }
  };
  if (now) return run();
  persistTimer = setTimeout(run, 400);
  return Promise.resolve();
}

// A profile that has a home city (saved from a form) but no county must not be
// asked which county it is in: the city already says (zack, 2026-12-19).
function fillFromProfile(profile) {
  const notes = [];
  const place = done.has('county') ? null : placeFromProfile(profile, { ...ctx, cityCounties: CITY_COUNTIES });
  if (place) {
    applyAnswer(answers, 'state', place.state, ctx);
    applyAnswer(answers, 'county', place.counties, ctx);
    for (const id of ['state', 'county']) { done.add(id); fromProfile.add(id); }
    notes.push(`your area is ${place.counties.join(' and ')} County (from ${place.city})`);
  }
  const more = inferFromProfile(profile);
  if (more.household != null && !done.has('household')) {
    applyAnswer(answers, 'household', more.household, ctx);
    done.add('household'); fromProfile.add('household');
    notes.push(`${more.household} ${more.household === 1 ? 'person' : 'people'} in your home`);
  }
  if (more.situation && !done.has('situation')) {
    applyAnswer(answers, 'situation', more.situation, ctx);
    done.add('situation'); fromProfile.add('situation');
    notes.push('you rent');
  }
  const patch = {};
  for (const key of more.yes) {
    answers.circumstances[key] = true;
    known.add(key);
    if (CIRCUMSTANCE_FIELDS[key]) patch[CIRCUMSTANCE_FIELDS[key]] = true;
    notes.push(CIRCUMSTANCE_NOTE[key]);
  }
  if (Object.keys(patch).length) saveToProfile(patch).catch(() => {});
  if (notes.length) {
    placeNote = `From your profile I already know ${listOf(notes)}. Change anything on your profile card.`;
    persist();
  }
}

const CIRCUMSTANCE_NOTE = {
  crisis: 'you may have to leave your home', unhoused: "you don't have a stable place right now", children: 'there are children at home',
  veteran: 'someone served in the military', disability: 'someone has a disability', senior: 'someone is 60 or older',
  utilityAccount: 'a utility account is in your name', firstTimeBuyer: "you'd be a first-time buyer",
};
const listOf = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// One message can answer several questions ("I'm behind on rent, it's me and
// my 2 kids in Medford"). Take everything it says for questions still open,
// so none of them is asked later (zack, 2026-12-19), and say what was taken.
function takeExtras(text, currentId) {
  const { steps, circumstances } = readEverything(text, { ...ctx, cityCounties: CITY_COUNTIES }, currentId);
  const took = [];
  const open = (id) => id !== currentId && !done.has(id);
  if (steps.place && open('county') && open('state')) {
    applyAnswer(answers, 'state', steps.place.state, ctx);
    applyAnswer(answers, 'county', steps.place.counties, ctx);
    done.add('state'); done.add('county'); heard.add('state'); heard.add('county'); said.state = text;
    took.push(`${steps.place.counties.join(' and ')} County`);
  }
  if (steps.help && open('help')) {
    applyAnswer(answers, 'help', steps.help, ctx);
    done.add('help'); heard.add('help');
    took.push(`help with ${STEPS.find((x) => x.id === 'help').label(answers, ctx).toLowerCase()}`);
  }
  const asked = (id) => STEPS.find((x) => x.id === id).asked(answers);
  if (steps.situation && open('situation') && asked('situation')) {
    applyAnswer(answers, 'situation', steps.situation, ctx);
    done.add('situation'); heard.add('situation');
    took.push(steps.situation === 'renting' ? 'you rent' : 'you own your home');
  }
  if (steps.bedrooms && open('bedrooms') && asked('bedrooms')) {
    answers.bedrooms = steps.bedrooms.bedrooms ?? answers.bedrooms;
    answers.maxRent = steps.bedrooms.maxRent ?? answers.maxRent;
    // The budget is the part that matters for rentals; a bedroom count alone
    // is kept and the question then asks only for the budget.
    if (answers.maxRent != null) done.add('bedrooms'); heard.add('bedrooms');
    took.push([steps.bedrooms.bedrooms ? `${steps.bedrooms.bedrooms} bedrooms` : '', steps.bedrooms.maxRent ? `up to $${steps.bedrooms.maxRent.toLocaleString('en-US')}` : ''].filter(Boolean).join(', '));
  }
  if (steps.household && open('household')) {
    applyAnswer(answers, 'household', steps.household, ctx);
    done.add('household'); heard.add('household');
    took.push(`${steps.household} ${steps.household === 1 ? 'person' : 'people'}`);
  }
  if (steps.income && open('income')) {
    applyAnswer(answers, 'income', steps.income.value, ctx);
    answers.incomePeriod = steps.income.period === 'month' ? 'month' : 'year';
    done.add('income'); heard.add('income');
    took.push(`about $${steps.income.value.toLocaleString('en-US')} a year`);
  }
  const patch = {};
  for (const key of circumstances) {
    if (known.has(key) || answers.circumstances[key]) continue;
    answers.circumstances[key] = true;
    known.add(key);
    if (CIRCUMSTANCE_FIELDS[key]) patch[CIRCUMSTANCE_FIELDS[key]] = true;
    took.push(CIRCUMSTANCE_NOTE[key]);
  }
  if (Object.keys(patch).length) saveToProfile(patch).catch(() => {});
  return took.filter(Boolean);
}

// --- Boot ---------------------------------------------------------------------------
async function boot() {
  loadPlan();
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
        returning = true;
        answers = { ...blankAnswers(), ...profileToAnswers(profile) };
        // Never re-ask a saved answer (CLAUDE.md).
        done = new Set([...stepsSatisfiedBy(profile)].filter((id) => STEPS.some((s) => s.id === id)));
        fromProfile = new Set(done);
        known = knownCircumstances(profile);
        fillFromProfile(profile);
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
