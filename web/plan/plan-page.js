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
import { loadApplied, unsaveOpportunity } from '../profile.js?v=__BUILD__';
import { screenAll } from '../matcher.js?v=__BUILD__';
import { fetchProgramCatalogue, fetchLimitRows, lookupLimit } from '../data-api.js?v=__BUILD__';
import { planLines, readPlan, writePlan, choicesFor, planProgress, splitDocuments, STATUSES, trackingFor, statusInfo, followUpLabel, programsOutsideResults, toggleChoice } from '../hub/plan.js?v=__BUILD__';
import { readAnswers, mergeSaved, persistTracking } from './plan-state.js?v=__BUILD__';
import { phoneLink, pickCrisisLine } from '../crisis.js?v=__BUILD__';
import { plainProgramText, applicantText } from '../plain-text.js?v=__BUILD__';
import { openness } from '../insights.js?v=__BUILD__';
import { appliedLabel } from '../copy-answers.js?v=__BUILD__';
import { el, $ } from '../account-ui.js?v=__BUILD__';

const DOCS_KEY = 'toto-plan-docs';
const user = currentUser();
let plan = null;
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

function readDocs() {
  try { return new Set(JSON.parse(sessionStorage.getItem(DOCS_KEY) || '[]')); } catch { return new Set(); }
}
function writeDocs(set) {
  try { sessionStorage.setItem(DOCS_KEY, JSON.stringify([...set])); } catch { /* private mode */ }
}

const workLink = (lineId, label = 'Work on this with Toto') =>
  el('a', { class: 'plink', href: `../hub/?need=${encodeURIComponent(lineId)}` }, [label]);

// Status, note, who you talked to and a follow-up date for one thing in the
// plan. A native select and a disclosure: no custom widgets to learn.
let uid = 0;
function tracker(ref, appliedAt, name) {
  const t = trackingFor(plan, ref, { applied: Boolean(appliedAt) });
  const n = ++uid;
  const sel = el('select', { id: `st-${n}`, class: 'tsel' }, STATUSES.map((s) => {
    const o = el('option', { value: s.id, text: s.label });
    if (s.id === t.status) o.selected = true;
    return o;
  }));
  const pill = el('span', { class: `pstate pstate--${statusInfo(t.status).tone}`, text: statusInfo(t.status).label });
  const fu = followUpLabel(t.followUp);
  const due = fu ? el('p', { class: `tfu${fu.due ? ' tfu--due' : ''}`, text: fu.text }) : null;
  const saved = el('span', { class: 'tsaved', role: 'status' });
  const keep = async (patch, msg) => {
    saved.textContent = 'Saving…';
    const where = await persistTracking(user, plan, ref, patch);
    writePlan(plan);
    saved.textContent = where === 'account' ? 'Saved' : user ? 'Saved on this device' : 'Saved in this tab';
    say(msg);
  };
  sel.addEventListener('change', () => {
    const info = statusInfo(sel.value);
    pill.textContent = info.label;
    pill.className = `pstate pstate--${info.tone}`;
    keep({ status: sel.value }, `${name}: ${info.label}.`);
  });
  const note = el('textarea', { id: `nt-${n}`, rows: '2', maxlength: '2000' }); note.value = t.note;
  const contact = el('input', { id: `ct-${n}`, type: 'text', maxlength: '200', autocomplete: 'off' }); contact.value = t.contact;
  const date = el('input', { id: `fu-${n}`, type: 'date' }); date.value = t.followUp;
  const details = el('details', { class: 'tmore' }, [
    el('summary', { text: t.note || t.contact || t.followUp ? 'Notes and follow-up' : 'Add a note or follow-up date' }),
    el('div', { class: 'tform' }, [
      el('div', { class: 'tf' }, [el('label', { for: `ct-${n}`, text: 'Who you talked to' }), contact]),
      el('div', { class: 'tf' }, [el('label', { for: `fu-${n}`, text: 'Follow up on' }), date]),
      el('div', { class: 'tf tf--wide' }, [el('label', { for: `nt-${n}`, text: 'Note' }), note]),
      el('div', { class: 'row' }, [
        el('button', { type: 'button', class: 'go go--primary', text: 'Save note', onclick: async () => {
          await keep({ note: note.value, contact: contact.value, followUp: date.value }, `Saved your note for ${name}.`);
          const label = followUpLabel(date.value);
          if (due) due.remove();
          if (label) details.before(el('p', { class: `tfu${label.due ? ' tfu--due' : ''}`, text: label.text }));
        } }),
      ]),
    ]),
  ]);
  return { pill, block: el('div', { class: 'track' }, [
    el('div', { class: 'tline' }, [el('label', { for: `st-${n}`, text: 'Status' }), sel, saved]),
    due,
    details,
  ]) };
}

function programRow(match, applied) {
  const { program } = match;
  const phone = phoneLink(program.contacts?.phone);
  const appliedAt = applied.get(program.program_id);
  const open = openness(program);
  const step = applicantText(program.application_method, 'method') || (phone ? 'Call to ask how to apply.' : null);
  const benefit = applicantText(program.benefit_summary || program.max_benefit, 'benefit');
  const track = tracker({ kind: 'program', id: program.program_id }, appliedAt, program.program_name);
  return el('li', { class: 'pitem' }, [
    el('div', { class: 'pitem__head' }, [
      el('h3', { text: program.program_name }),
      track.pill,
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
    track.block,
  ]);
}

function rentalRow(ref) {
  const l = ref.snapshot || {};
  const where = l.address && l.city && String(l.address).toLowerCase().includes(String(l.city).toLowerCase()) ? l.address : [l.address, l.city].filter(Boolean).join(', ');
  const affordable = l.kind === 'affordable';
  const title = affordable ? l.name : l.rent != null ? `${money(l.rent)} a month` : ref.name || 'Rental';
  const track = tracker({ kind: 'listing', id: ref.id, snapshot: l }, null, title);
  return el('li', { class: 'pitem' }, [
    el('div', { class: 'pitem__head' }, [
      el('h3', { text: title }),
      track.pill,
    ]),
    where ? p(where, 'pitem__who') : null,
    affordable && l.estimate ? el('p', { class: 'pitem__next' }, [el('strong', { text: 'Wait: ' }), l.estimate]) : null,
    el('p', { class: 'pitem__next' }, [el('strong', { text: 'Next step: ' }), affordable ? 'Call to get on the waitlist, and keep your contact details current with them.' : 'Call or message to ask about a viewing. Listings change fast.']),
    el('div', { class: 'pitem__acts' }, [
      phoneLink(l.phone) ? el('a', { class: 'go go--primary', href: phoneLink(l.phone).href, text: `Call ${phoneLink(l.phone).display}` }) : null,
      /^https:\/\//.test(l.url || '') ? el('a', { class: 'go', href: l.url, target: '_blank', rel: 'noopener', text: affordable ? 'How to apply' : 'View listing' }) : null,
    ]),
    track.block,
  ]);
}

function needSection(line, index, applied) {
  const picks = choicesFor(plan, line.id);
  const skipped = plan.skipped.has(line.id);
  const items = line.id === 'rentals' || line.id === 'waitlists'
    ? picks.map(rentalRow)
    : picks.map((ref) => line.items.find((m) => m.program.program_id === ref.id)).filter(Boolean).map((m) => programRow(m, applied));
  const status = items.length ? `${items.length} in your plan` : skipped ? 'Skipped for now' : 'Not chosen yet';
  const options = line.id === 'rentals' || line.id === 'waitlists' ? null : line.items.length;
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
    el('div', { class: 'need-sec__foot' }, [line.id === 'waitlists'
      ? el('a', { class: 'plink', href: '../matches/' }, ['Find more in Matches'])
      : workLink(line.id, items.length ? 'Change this with Toto' : 'Work on this with Toto')]),
  ]);
}

// Pilot readiness REGION-1: programs chosen earlier that today's results no
// longer hold (a new area, or a changed answer). Their status and notes stay;
// the person decides whether to keep them.
function outsideSection(outside, catalogue, answers, applied) {
  if (!outside.length) return null;
  const where = answers.counties?.length ? `${answers.counties.join(' and ')} County` : 'your area';
  const rows = outside.map(({ lineId, ref }) => {
    const program = catalogue.get(String(ref.id));
    const name = program?.program_name || ref.name || 'A program you saved';
    const serves = program ? [...new Set((program.program_counties || []).map((c) => `${c.county}${c.state_code ? `, ${c.state_code}` : ''}`))].slice(0, 3).join('; ') : null;
    const track = tracker({ kind: 'program', id: ref.id }, applied.get(String(ref.id)), name);
    const remove = el('button', { type: 'button', class: 'go', text: 'Take out of my plan', onclick: () => {
      toggleChoice(plan, lineId, ref);
      writePlan(plan);
      if (user) unsaveOpportunity({ kind: 'program', id: ref.id }).catch(() => {});
      remove.closest('li')?.remove();
      say(`Took ${name} out of your plan.`);
    } });
    return el('li', { class: 'pitem pitem--outside' }, [
      el('div', { class: 'pitem__head' }, [el('h3', { text: name }), track.pill]),
      p(program
        ? `May no longer serve ${where}.${serves ? ` Listed for ${serves}.` : ''} Check with them before you rely on it.`
        : 'No longer listed in Toto. Check with the program before you rely on it.', 'pitem__open pitem__open--closed'),
      el('div', { class: 'pitem__acts' }, [
        program && phoneLink(program.contacts?.phone) ? el('a', { class: 'go', href: phoneLink(program.contacts.phone).href, text: `Call ${phoneLink(program.contacts.phone).display}` }) : null,
        remove,
      ]),
      track.block,
    ]);
  });
  return el('section', { class: 'need-sec', 'aria-labelledby': 'need-outside' }, [
    el('div', { class: 'need-sec__head' }, [el('h2', { id: 'need-outside', text: 'May no longer fit your answers' }), el('span', { class: 'need-sec__status', text: `${rows.length} kept` })]),
    p(`You chose these earlier. They are not in your matches for ${where} now, maybe because your area or answers changed. Your notes and statuses are kept.`, 'need-sec__empty'),
    el('ul', { class: 'plist' }, rows),
  ]);
}

const DONE = new Set(['submitted', 'waitlist', 'approved', 'not_approved']);
function nextUp(lines, applied) {
  // A follow-up that is due comes first; then the first program not yet acted on.
  for (const line of lines) {
    for (const ref of choicesFor(plan, line.id)) {
      const m = line.items.find((x) => x.program.program_id === ref.id);
      const t = trackingFor(plan, { kind: 'program', id: ref.id }, { applied: applied.has(ref.id) });
      if (m && followUpLabel(t.followUp)?.due) return m;
    }
  }
  for (const line of lines) {
    if (line.id === 'rentals') continue;
    for (const ref of choicesFor(plan, line.id)) {
      const m = line.items.find((x) => x.program.program_id === ref.id);
      const t = trackingFor(plan, { kind: 'program', id: ref.id }, { applied: applied.has(ref.id) });
      if (m && !DONE.has(t.status)) return m;
    }
  }
  return null;
}

function nextCard(match) {
  const { program } = match;
  const fu = followUpLabel(trackingFor(plan, { kind: 'program', id: program.program_id }).followUp);
  const phone = phoneLink(program.contacts?.phone);
  return el('section', { class: 'nextup', 'aria-labelledby': 'nextup-h' }, [
    el('h2', { id: 'nextup-h', class: 'nextup__label', text: 'Do this next' }),
    el('p', { class: 'nextup__name', text: phone ? `Call ${program.program_name}` : program.program_name }),
    fu?.due ? p(fu.text, 'nextup__hint') : applicantText(program.contacts?.intake_hours, 'hours') ? p(applicantText(program.contacts.intake_hours, 'hours'), 'nextup__hint') : null,
    el('div', { class: 'pitem__acts' }, [
      phone ? el('a', { class: 'go go--light', href: phone.href, text: `Call ${phone.display}` }) : null,
      program.apply_link ? el('a', { class: 'go go--outline', href: program.apply_link, target: '_blank', rel: 'noopener', text: 'Apply online' }) : null,
    ]),
  ]);
}

function documentsCard(lines) {
  const docs = new Map();
  for (const line of lines) {
    for (const ref of choicesFor(plan, line.id)) {
      const m = line.items.find((x) => x.program.program_id === ref.id);
      for (const d of splitDocuments(applicantText(m?.program.required_documents, 'documents'))) {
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
  const answers = await readAnswers(user);
  if (!answers) return emptyState('You have not started a plan yet. Toto asks a few questions, then helps you pick what to work on, one need at a time.');

  let screening;
  let catalogue = new Map();
  try {
    const { programs, proportionalStandards } = await fetchProgramCatalogue();
    catalogue = new Map(programs.map((x) => [String(x.program_id), x]));
    const limits = answers.areaIds?.length ? await fetchLimitRows(answers.areaIds, answers.statewideAreaId).catch(() => null) : null;
    screening = screenAll(programs, answers, (std, tier, size) => lookupLimit(limits, std, tier, size), proportionalStandards);
  } catch {
    return emptyState("Your plan didn't load just now. Check your connection and try again.");
  }
  const lines = planLines(screening.results, answers);
  plan = readPlan();
  let applied = new Map();
  if (user) {
    // What is saved to the account fills the plan (and its statuses), on any device.
    [applied] = await Promise.all([loadApplied().catch(() => new Map()), mergeSaved(plan, lines)]);
    writePlan(plan);
  }
  // Waitlist buildings added from Matches get a section of their own.
  if (choicesFor(plan, 'waitlists').length) lines.push({ id: 'waitlists', label: 'Waitlist buildings', items: [], strong: 0 });
  const outside = programsOutsideResults(plan, lines);
  if (!lines.length && !outside.length) return emptyState('Toto did not find a clear program match for your answers. Call 211 to talk to a person who knows local help, or change an answer with Toto.');

  const [decided, total] = planProgress(lines.filter((l) => l.id !== 'waitlists'), plan);
  const area = [answers.counties?.length ? `${answers.counties.join(' and ')} County` : null, answers.householdSize ? `${answers.householdSize} ${answers.householdSize === 1 ? 'person' : 'people'}` : null, answers.maxRent ? `rent up to ${money(answers.maxRent)}` : null].filter(Boolean).join(', ');
  const crisis = pickCrisisLine(screening.results, answers);
  const crisisPhone = crisis && phoneLink(crisis.program.contacts.phone);
  const next = nextUp(lines, applied);

  const side = [next ? nextCard(next) : null, documentsCard(lines), keepCard()].filter(Boolean);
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
      el('div', { class: 'planpage__needs' }, [...lines.map((line, i) => needSection(line, i, applied)), outsideSection(outside, catalogue, answers, applied)].filter(Boolean)),
      side.length ? el('aside', { class: 'planpage__side', 'aria-label': 'Next step and what to bring' }, side) : null,
    ]),
    el('p', { class: 'hint planpage__foot' }, ['Program details are estimates. Each program makes its own decision. Want a person? Call ', el('a', { href: 'tel:211', text: '211' }), '.']),
  ].filter(Boolean));
  main.removeAttribute('aria-busy');
  say(`Your housing plan. ${decided} of ${total} needs done.`);
}

boot();
