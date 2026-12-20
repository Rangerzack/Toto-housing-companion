// My plan (zack, 2026-12-20: "Make the housing plan you build outside of the
// chat, and an option to see the housing plan if you want or keep working on
// it with toto"; he chose the design team's direction A, a page of its own).
//
// The chat builds the plan one need at a time; this page shows all of it: the
// one thing to do next, each need with what was chosen (several per need),
// what to bring, and "Work on this with Toto" back into the chat on that need.
// Same answers, same matcher, same plan lines as the hub (one matcher rule):
// nothing here decides eligibility. No innerHTML: the session is in
// localStorage, so every node is built with el().

import { currentUser, signOut } from '../auth.js?v=__BUILD__';
import { loadProfile, profileToAnswers, loadSaved, loadApplied } from '../profile.js?v=__BUILD__';
import { screenAll } from '../matcher.js?v=__BUILD__';
import { fetchProgramCatalogue, fetchLimitRows, lookupLimit } from '../data-api.js?v=__BUILD__';
import { planLines, readPlan, writePlan, choicesFor, isChosen, toggleChoice, planProgress, splitDocuments } from '../hub/plan.js?v=__BUILD__';
import { blankAnswers } from '../hub/flow.js?v=__BUILD__';
import { phoneLink, pickCrisisLine } from '../crisis.js?v=__BUILD__';
import { plainProgramText } from '../plain-text.js?v=__BUILD__';
import { openness } from '../insights.js?v=__BUILD__';
import { appliedLabel } from '../copy-answers.js?v=__BUILD__';
import { el, $ } from '../account-ui.js?v=__BUILD__';

const HUB_SESSION = 'toto-hub';
const DOCS_KEY = 'toto-plan-docs';
const user = currentUser();
const main = $('#plan-main');
const money = (n) => `$${new Intl.NumberFormat('en-US').format(Math.round(n))}`;
const p = (text, cls) => el('p', { class: cls || null, text });
const say = (text) => { const s = $('#plan-status'); s.textContent = ''; setTimeout(() => { s.textContent = text; }, 50); };

function renderAccount() {
  const host = $('#acct');
  host.replaceChildren(user
    ? el('details', { class: 'menu' }, [
        el('summary', { class: 'me', 'aria-label': 'Your account', text: (user.email || '?').charAt(0).toUpperCase() }),
        el('div', { class: 'menu__list' }, [
          el('a', { href: '../profile/', text: 'Profile and documents' }),
          el('button', { type: 'button', text: 'Sign out', onclick: async () => { await signOut(); location.reload(); } }),
        ]),
      ])
    : el('a', { class: 'ghost', href: `../login/?next=${encodeURIComponent(location.pathname)}`, text: 'Sign in' }));
}

// The answers the plan was built from: this tab's chat first (freshest), then
// the saved profile. A guest with neither has no plan yet.
async function readAnswers() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(HUB_SESSION) || 'null');
    if (raw?.answers?.state) return { ...blankAnswers(), ...raw.answers };
  } catch { /* fall through */ }
  if (!user) return null;
  const profile = await loadProfile().catch(() => null);
  if (!profile?.state) return null;
  return { ...blankAnswers(), ...profileToAnswers(profile) };
}

function readDocs() {
  try { return new Set(JSON.parse(sessionStorage.getItem(DOCS_KEY) || '[]')); } catch { return new Set(); }
}
function writeDocs(set) {
  try { sessionStorage.setItem(DOCS_KEY, JSON.stringify([...set])); } catch { /* private mode */ }
}

const workLink = (lineId, label = 'Work on this with Toto') =>
  el('a', { class: 'plink', href: `../hub/?need=${encodeURIComponent(lineId)}` }, [label]);

function programRow(match, applied) {
  const { program } = match;
  const phone = phoneLink(program.contacts?.phone);
  const appliedAt = applied.get(program.program_id);
  const open = openness(program);
  const step = program.application_method ? plainProgramText(program.application_method) : phone ? 'Call to ask how to apply.' : null;
  const benefit = plainProgramText(program.benefit_summary || program.max_benefit);
  return el('li', { class: 'pitem' }, [
    el('div', { class: 'pitem__head' }, [
      el('h3', { text: program.program_name }),
      el('span', { class: `pstate${appliedAt ? ' pstate--done' : ''}`, text: appliedAt ? appliedLabel(appliedAt).replace(' ✓', '') : 'Not started' }),
    ]),
    program.administrator ? p(program.administrator, 'pitem__who') : null,
    benefit ? el('p', { class: 'pitem__ben' }, [el('strong', { text: 'May get: ' }), benefit]) : null,
    open?.label ? p(open.label, `pitem__open${open.state === 'closed' ? ' pitem__open--closed' : ''}`) : null,
    step ? el('p', { class: 'pitem__next' }, [el('strong', { text: 'Next step: ' }), step]) : null,
    el('div', { class: 'pitem__acts' }, [
      phone ? el('a', { class: 'go go--primary', href: phone.href, 'aria-label': `Call ${program.program_name}, ${phone.display}`, text: `Call ${phone.display}` }) : null,
      program.apply_link ? el('a', { class: 'go', href: program.apply_link, target: '_blank', rel: 'noopener', text: 'Apply online' }) : null,
      !program.apply_link && /^https:\/\//.test(program.contacts?.website || program.source_url || '')
        ? el('a', { class: 'go', href: program.contacts?.website || program.source_url, target: '_blank', rel: 'noopener', text: 'Program website' })
        : null,
    ]),
  ]);
}

function rentalRow(ref) {
  const l = ref.snapshot || {};
  const where = l.address && l.city && String(l.address).toLowerCase().includes(String(l.city).toLowerCase()) ? l.address : [l.address, l.city].filter(Boolean).join(', ');
  return el('li', { class: 'pitem' }, [
    el('div', { class: 'pitem__head' }, [
      el('h3', { text: l.rent != null ? `${money(l.rent)} a month` : ref.name || 'Rental' }),
      el('span', { class: 'pstate', text: 'Saved' }),
    ]),
    where ? p(where, 'pitem__who') : null,
    el('p', { class: 'pitem__next' }, [el('strong', { text: 'Next step: ' }), 'Call or message to ask about a viewing. Listings change fast.']),
    el('div', { class: 'pitem__acts' }, [
      phoneLink(l.phone) ? el('a', { class: 'go go--primary', href: phoneLink(l.phone).href, text: `Call ${phoneLink(l.phone).display}` }) : null,
      /^https:\/\//.test(l.url || '') ? el('a', { class: 'go', href: l.url, target: '_blank', rel: 'noopener', text: 'View listing' }) : null,
    ]),
  ]);
}

function needSection(line, index, plan, applied) {
  const picks = choicesFor(plan, line.id);
  const skipped = plan.skipped.has(line.id);
  const items = line.id === 'rentals'
    ? picks.map(rentalRow)
    : picks.map((ref) => line.items.find((m) => m.program.program_id === ref.id)).filter(Boolean).map((m) => programRow(m, applied));
  const status = items.length ? `${items.length} in your plan` : skipped ? 'Skipped for now' : 'Not chosen yet';
  const options = line.id === 'rentals' ? null : line.items.length;
  return el('section', { class: 'need-sec', 'aria-labelledby': `need-${line.id}` }, [
    el('div', { class: 'need-sec__head' }, [
      el('span', { class: 'need-sec__n', 'aria-hidden': 'true', text: String(index + 1) }),
      el('h2', { id: `need-${line.id}`, text: line.label }),
      el('span', { class: 'need-sec__status', text: status }),
    ]),
    items.length
      ? el('ul', { class: 'plist' }, items)
      : p(skipped
        ? `You skipped this for now.${options ? ` ${options} option${options === 1 ? '' : 's'} may still help.` : ''}`
        : `Nothing chosen yet.${options ? ` Toto found ${options} option${options === 1 ? '' : 's'}.` : ''}`, 'need-sec__empty'),
    el('div', { class: 'need-sec__foot' }, [workLink(line.id, items.length ? 'Change this with Toto' : 'Work on this with Toto')]),
  ]);
}

function nextUp(lines, plan, applied) {
  for (const line of lines) {
    if (line.id === 'rentals') continue;
    for (const ref of choicesFor(plan, line.id)) {
      const m = line.items.find((x) => x.program.program_id === ref.id);
      if (m && !applied.has(m.program.program_id)) return m;
    }
  }
  return null;
}

function nextCard(match) {
  const { program } = match;
  const phone = phoneLink(program.contacts?.phone);
  return el('section', { class: 'nextup', 'aria-labelledby': 'nextup-h' }, [
    el('h2', { id: 'nextup-h', class: 'nextup__label', text: 'Do this next' }),
    el('p', { class: 'nextup__name', text: phone ? `Call ${program.program_name}` : program.program_name }),
    program.contacts?.intake_hours ? p(program.contacts.intake_hours, 'nextup__hint') : null,
    el('div', { class: 'pitem__acts' }, [
      phone ? el('a', { class: 'go go--light', href: phone.href, text: `Call ${phone.display}` }) : null,
      program.apply_link ? el('a', { class: 'go go--outline', href: program.apply_link, target: '_blank', rel: 'noopener', text: 'Apply online' }) : null,
    ]),
  ]);
}

function documentsCard(lines, plan) {
  const docs = new Map();
  for (const line of lines) {
    for (const ref of choicesFor(plan, line.id)) {
      const m = line.items.find((x) => x.program.program_id === ref.id);
      for (const d of splitDocuments(m?.program.required_documents)) {
        const key = d.toLowerCase();
        if (!docs.has(key)) docs.set(key, d);
      }
    }
  }
  if (!docs.size) return null;
  const ticked = readDocs();
  return el('section', { class: 'docs', 'aria-labelledby': 'docs-h' }, [
    el('h2', { id: 'docs-h', text: 'What to bring' }),
    p('From the programs in your plan. Ticks stay on this device.', 'hint'),
    el('ul', { class: 'docs__list' }, [...docs.entries()].slice(0, 12).map(([key, label], i) => {
      const id = `doc-${i}`;
      const box = el('input', { type: 'checkbox', id });
      box.checked = ticked.has(key);
      box.addEventListener('change', () => { if (box.checked) ticked.add(key); else ticked.delete(key); writeDocs(ticked); });
      return el('li', {}, [box, el('label', { for: id, text: label.charAt(0).toUpperCase() + label.slice(1) })]);
    })),
  ]);
}

function keepCard() {
  if (user) return null;
  return el('section', { class: 'keep' }, [
    el('h2', { text: 'Keep this plan' }),
    p('Right now it is kept in this tab only. Create a free account to keep it on any device and let Toto help you apply.'),
    el('a', { class: 'primary', href: `../signup/?next=${encodeURIComponent('../plan/')}`, text: 'Create an account' }),
  ]);
}

function emptyState(text) {
  main.replaceChildren(
    el('h1', { text: 'Your housing plan' }),
    p(text, 'planpage__meta'),
    el('div', { class: 'row' }, [el('a', { class: 'primary', href: '../hub/', text: 'Build my plan with Toto' })]),
    el('p', { class: 'hint' }, ['Need help right now? Call ', el('a', { href: 'tel:211', text: '211' }), ' any time.']),
  );
  main.removeAttribute('aria-busy');
}

async function boot() {
  renderAccount();
  const answers = await readAnswers();
  if (!answers) return emptyState('You have not started a plan yet. Toto asks a few questions, then helps you pick what to work on, one need at a time.');

  let screening;
  try {
    const { programs, proportionalStandards } = await fetchProgramCatalogue();
    const limits = answers.areaIds?.length ? await fetchLimitRows(answers.areaIds, answers.statewideAreaId).catch(() => null) : null;
    screening = screenAll(programs, answers, (std, tier, size) => lookupLimit(limits, std, tier, size), proportionalStandards);
  } catch {
    return emptyState("Your plan didn't load just now. Check your connection and try again.");
  }
  const lines = planLines(screening.results, answers);
  const plan = readPlan();
  let applied = new Map();
  if (user) {
    // What is saved to the account fills the plan, on any device.
    const [saved, appliedMap] = await Promise.all([loadSaved().catch(() => []), loadApplied().catch(() => new Map())]);
    applied = appliedMap;
    const ids = new Set(saved.filter((r) => r.kind === 'program').map((r) => r.program_id));
    for (const line of lines) {
      if (line.id === 'rentals') continue;
      for (const m of line.items.filter((x) => ids.has(x.program.program_id))) {
        if (!isChosen(plan, line.id, m.program.program_id)) toggleChoice(plan, line.id, { kind: 'program', id: m.program.program_id, name: m.program.program_name });
      }
    }
    if (lines.some((l) => l.id === 'rentals')) {
      for (const r of saved.filter((x) => x.kind === 'listing' && x.snapshot)) {
        if (!isChosen(plan, 'rentals', r.listing_id)) toggleChoice(plan, 'rentals', { kind: 'listing', id: r.listing_id, name: r.snapshot.address || 'Rental', snapshot: r.snapshot });
      }
    }
    writePlan(plan);
  }
  if (!lines.length) return emptyState('Toto did not find a clear program match for your answers. Call 211 to talk to a person who knows local help, or change an answer with Toto.');

  const [decided, total] = planProgress(lines, plan);
  const area = [answers.counties?.length ? `${answers.counties.join(' and ')} County` : null, answers.householdSize ? `${answers.householdSize} ${answers.householdSize === 1 ? 'person' : 'people'}` : null, answers.maxRent ? `rent up to ${money(answers.maxRent)}` : null].filter(Boolean).join(', ');
  const crisis = pickCrisisLine(screening.results, answers);
  const crisisPhone = crisis && phoneLink(crisis.program.contacts.phone);
  const next = nextUp(lines, plan, applied);

  const side = [next ? nextCard(next) : null, documentsCard(lines, plan), keepCard()].filter(Boolean);
  // A null child would print as "null": filter first.
  main.replaceChildren(...[
    el('div', { class: 'planpage__intro' }, [
      el('h1', { text: 'Your housing plan' }),
      p(`${area ? `${area}. ` : ''}${decided} of ${total} needs have a choice or are skipped for now.`, 'planpage__meta'),
      el('div', { class: 'row' }, [el('a', { class: 'ghost', href: '../hub/', text: 'Keep working with Toto' })]),
    ]),
    crisisPhone
      ? el('p', { class: 'sos' }, [el('strong', { text: 'Need help right now? ' }), `${crisis.program.program_name}: `, el('a', { href: crisisPhone.href, text: `Call ${crisisPhone.display}` })])
      : null,
    el('div', { class: 'planpage__grid' }, [
      el('div', { class: 'planpage__needs' }, lines.map((line, i) => needSection(line, i, plan, applied))),
      side.length ? el('aside', { class: 'planpage__side', 'aria-label': 'Next step and what to bring' }, side) : null,
    ]),
    el('p', { class: 'hint planpage__foot' }, ['Program details are estimates. Each program makes its own decision. Want a person? Call ', el('a', { href: 'tel:211', text: '211' }), '.']),
  ].filter(Boolean));
  main.removeAttribute('aria-busy');
  say(`Your housing plan. ${decided} of ${total} needs done.`);
}

boot();
