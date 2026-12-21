// Matches (overhaul phase 3): everything that may help, in one place, with
// filters. Recommended / Rentals / Waitlists / Programs, filtered by area,
// budget, bedrooms, type, need, open now and confidence. Every card answers
// what it is, why it is here, what you might get, what is known, what still
// needs checking, when it was verified, and one next step; eligibility,
// availability and plan status are separate pills, never merged.
//
// Same answers, same matcher, same plan as the hub and My plan (one matcher
// rule): this page only reads and filters, it decides nothing. Filters hide
// from view; they never exclude in the matcher. No innerHTML: the session is
// in localStorage, so every node is built with el().

import { currentUser, signOut } from '../auth.js?v=__BUILD__';
import { loadApplied } from '../profile.js?v=__BUILD__';
import { screenAll } from '../matcher.js?v=__BUILD__';
import { fetchProgramCatalogue, fetchLimitRows, lookupLimit, fetchAffordable } from '../data-api.js?v=__BUILD__';
import { HOUSING_API_URL, HOUSING_API_HEADERS, CITY_COUNTIES } from '../config.js?v=__BUILD__';
import { fetchListings, screenListings, nearbyCounties, rentalCounties, areaCities, bedroomsLabel } from '../housing.js?v=__BUILD__';
import { screenAffordable, waitlistLabel, WAITLIST_NOTE, waitlistState, WAITLIST_COMING_SOON } from '../affordable.js?v=__BUILD__';
import { planLines, readPlan, writePlan, isChosen, trackingFor, statusInfo, splitByRelevance } from '../hub/plan.js?v=__BUILD__';
import { readAnswers, rememberAnswer, mergeSaved, persistChoice, waitlistSnapshot } from '../plan/plan-state.js?v=__BUILD__';
import { phoneLink, pickCrisisLine } from '../crisis.js?v=__BUILD__';
import { plainProgramText, applicantText } from '../plain-text.js?v=__BUILD__';
import { openness } from '../insights.js?v=__BUILD__';
import { el, $ } from '../account-ui.js?v=__BUILD__';

const user = currentUser();
const main = $('#m-main');
const money = (n) => `$${new Intl.NumberFormat('en-US').format(Math.round(n))}`;
const p = (text, cls) => el('p', { class: cls || null, text });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const say = (text) => { const s = $('#m-status'); s.textContent = ''; setTimeout(() => { s.textContent = text; }, 50); };
const forCity = (city, st) => CITY_COUNTIES[String(st || '').toUpperCase()]?.[String(city).trim().toLowerCase()] || null;
const PAGE = 8;

const TABS = [
  { id: 'recommended', label: 'Recommended' },
  { id: 'rentals', label: 'Rentals' },
  { id: 'waitlists', label: 'Waitlists' },
  { id: 'programs', label: 'Programs' },
];

// --- State -------------------------------------------------------------------
let answers = null;
let screening = null;
let lines = [];
let lineOf = new Map();
let plan = null;
let applied = new Map();
let listings;          // undefined = loading, null = failed, [] = none
let rentals = [];
let properties;        // undefined = loading
let waitlists = [];
let limits = null;
const shown = { rentals: PAGE, waitlists: PAGE, programs: PAGE, others: PAGE };
let othersOpen = false;
const filters = {
  tab: 'recommended',
  need: 'all',
  openNow: false,
  likelyOnly: false,
  maxRent: null,
  bedrooms: 'any',
  type: 'any',
  waitlistOpen: false,
};

function renderAccount() {
  $('#acct').replaceChildren(user
    ? el('details', { class: 'menu' }, [
        el('summary', { class: 'me', 'aria-label': 'Your account', text: (user.email || '?').charAt(0).toUpperCase() }),
        el('div', { class: 'menu__list' }, [
          el('a', { href: '../profile/', text: 'Profile and documents' }),
          el('button', { type: 'button', text: 'Sign out', onclick: async () => { await signOut(); location.reload(); } }),
        ]),
      ])
    : el('a', { class: 'ghost', href: `../login/?next=${encodeURIComponent(location.pathname)}`, text: 'Sign in' }));
}

// --- Filtering (view only) -----------------------------------------------------
function visiblePrograms() {
  return screening.results.filter((m) => {
    if (filters.need !== 'all' && lineOf.get(m.program.program_id) !== filters.need) return false;
    if (filters.openNow && openness(m.program).state === 'closed') return false;
    if (filters.likelyOnly && m.verdict !== 'likely') return false;
    return true;
  });
}

function visibleRentals() {
  return rentals.filter(({ listing, rentSuspect }) => {
    if (filters.maxRent && listing.rent != null && listing.rent > filters.maxRent) return false;
    if (filters.maxRent && rentSuspect) return false;
    if (filters.bedrooms !== 'any' && listing.bedrooms != null && listing.bedrooms < Number(filters.bedrooms)) return false;
    if (filters.type !== 'any' && listing.type && listing.type !== filters.type) return false;
    return true;
  });
}

function visibleWaitlists() {
  return waitlists.filter((w) => {
    if (filters.waitlistOpen && w.property.waitlist_status !== 'open') return false;
    if (filters.likelyOnly && w.verdict !== 'likely') return false;
    return true;
  });
}

function activeFilterCount() {
  let n = 0;
  if (filters.tab === 'programs' || filters.tab === 'recommended') n += (filters.need !== 'all') + filters.openNow + filters.likelyOnly;
  if (filters.tab === 'rentals') n += (filters.maxRent !== answers.maxRent && filters.maxRent != null) + (filters.bedrooms !== 'any') + (filters.type !== 'any');
  if (filters.tab === 'waitlists') n += filters.waitlistOpen + filters.likelyOnly;
  if (filters.tab !== 'programs') n += answers.nearby === true;
  return n;
}

// --- Plan --------------------------------------------------------------------
function planButton(lineId, ref, name) {
  const on = isChosen(plan, lineId, ref.id);
  const btn = el('button', {
    type: 'button',
    class: on ? 'go go--done' : 'go go--primary',
    'aria-pressed': on ? 'true' : 'false',
    'aria-label': on ? `${name} is in your plan. Remove it` : `Add ${name} to your plan`,
    text: on ? 'In your plan ✓' : 'Add to plan',
  });
  btn.addEventListener('click', () => {
    const added = persistChoice(user, plan, lineId, ref);
    writePlan(plan);
    say(added ? `Added ${name} to your plan.` : `Took ${name} out of your plan.`);
    render({ keepFocus: btn.closest('[data-key]')?.dataset.key });
  });
  return btn;
}

function statusPill(ref, appliedAt) {
  const t = trackingFor(plan, ref, { applied: Boolean(appliedAt) });
  const info = statusInfo(t.status);
  return el('span', { class: `pill pill--status pill--${info.tone}`, text: `Plan: ${info.label}` });
}

// --- Cards ---------------------------------------------------------------------
function verifiedText(program) {
  const v = program.verification?.last_verified || program.verification?.research_date;
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? `Checked ${v}` : `Checked ${d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`;
}

function eligibilityPill(verdict, { rules = true } = {}) {
  if (!rules) return el('span', { class: 'pill pill--grey', text: 'Other resource' });
  return verdict === 'likely'
    ? el('span', { class: 'pill pill--ok', text: 'Likely fits' })
    : el('span', { class: 'pill pill--warn', text: 'Check details' });
}

function programCard(m) {
  const { program } = m;
  const lineId = lineOf.get(program.program_id) || 'other';
  const ref = { kind: 'program', id: program.program_id, name: program.program_name };
  const inPlan = isChosen(plan, lineId, ref.id);
  const phone = phoneLink(program.contacts?.phone);
  const open = openness(program);
  const benefit = applicantText(program.benefit_summary || program.max_benefit, 'benefit');
  // The most specific reason first: what was asked for or told us, not just the area.
  const why = (m.matched || []).find((x) => /asked for|told us|income|situation|requires/i.test(x)) || m.matched?.[0] || (program.category ? `Provides ${String(program.category).toLowerCase()}` : null);
  const step = applicantText(program.application_method, 'method') || (phone ? 'Call to ask how to apply.' : null);
  const checks = (m.checks || []).map(plainProgramText).filter(Boolean);
  const known = (m.matched || []).filter((x) => x !== why);
  const verified = verifiedText(program);
  const website = /^https:\/\//.test(program.contacts?.website || program.source_url || '') ? program.contacts?.website || program.source_url : null;
  return el('li', { class: 'mcard', 'data-key': `p:${program.program_id}` }, [
    el('div', { class: 'mcard__head' }, [
      el('h3', { text: program.program_name }),
      program.administrator ? p(program.administrator, 'pitem__who') : null,
    ]),
    el('div', { class: 'pills' }, [
      eligibilityPill(m.verdict, { rules: m.rulesOnFile !== false && m.verified !== false }),
      el('span', { class: `pill ${open.state === 'closed' ? 'pill--grey' : 'pill--plain'}`, text: open.label || 'Open now' }),
      inPlan ? statusPill(ref, applied.get(program.program_id)) : null,
    ]),
    why ? el('p', { class: 'mcard__line' }, [el('strong', { text: 'Why it’s here: ' }), why]) : null,
    benefit ? el('p', { class: 'mcard__line' }, [el('strong', { text: 'May get: ' }), benefit]) : null,
    known.length || checks.length || verified || open.note
      ? el('details', { class: 'mcard__more' }, [
          el('summary', { text: checks.length ? `Known and still to check (${checks.length})` : 'What’s known' }),
          known.length ? el('div', {}, [el('h4', { text: 'Known' }), el('ul', {}, known.map((k) => el('li', { text: k })))]) : null,
          checks.length ? el('div', {}, [el('h4', { text: 'Still to check' }), el('ul', {}, checks.map((c) => el('li', { text: c })))]) : null,
          open.note ? p(open.note, 'hint') : null,
          verified ? p(`${verified}. Each program makes its own decision.`, 'hint') : p('Each program makes its own decision.', 'hint'),
        ])
      : null,
    step ? el('p', { class: 'mcard__line' }, [el('strong', { text: 'Next step: ' }), step]) : null,
    el('div', { class: 'pitem__acts' }, [
      planButton(lineId, ref, program.program_name),
      phone ? el('a', { class: 'go', href: phone.href, 'aria-label': `Call ${program.program_name}, ${phone.display}`, text: `Call ${phone.display}` }) : null,
      program.apply_link ? el('a', { class: 'go', href: program.apply_link, target: '_blank', rel: 'noopener', text: 'Apply online' }) : null,
      !program.apply_link && !phone && website ? el('a', { class: 'go', href: website, target: '_blank', rel: 'noopener', text: 'Program website' }) : null,
    ]),
  ]);
}

function rentalCard({ listing, placed, rentSuspect }) {
  const ref = { kind: 'listing', id: String(listing.id ?? listing.url ?? listing.address), name: listing.address || listing.name, snapshot: listing };
  const inPlan = isChosen(plan, 'rentals', ref.id);
  const phone = phoneLink(listing.phone);
  const cap = answers.maxRent;
  const rentText = listing.rent != null && !rentSuspect ? `${money(listing.rent)} a month` : 'Rent not listed';
  const facts = [bedroomsLabel(listing.bedrooms), listing.bathrooms != null ? `${listing.bathrooms} bath` : null, listing.type].filter(Boolean).join(', ');
  const where = [listing.address, listing.city && !String(listing.address || '').toLowerCase().includes(String(listing.city).toLowerCase()) ? listing.city : null].filter(Boolean).join(', ');
  const why = cap && listing.rent != null && !rentSuspect
    ? (listing.rent <= cap ? `${money(cap - listing.rent)} under your ${money(cap)} cap` : `Over your ${money(cap)} cap`)
    : 'In your search area';
  return el('li', { class: 'mcard', 'data-key': `r:${ref.id}` }, [
    el('div', { class: 'mcard__head' }, [el('h3', { text: rentText }), where ? p(where, 'pitem__who') : null]),
    el('div', { class: 'pills' }, [
      el('span', { class: 'pill pill--plain', text: listing.availability || 'Call to ask when it’s free' }),
      placed === true ? null : el('span', { class: 'pill pill--grey', text: 'Location not confirmed' }),
      inPlan ? statusPill(ref) : null,
    ]),
    facts ? p(facts, 'mcard__line') : null,
    el('p', { class: 'mcard__line' }, [el('strong', { text: 'Why it’s here: ' }), why]),
    el('p', { class: 'mcard__line' }, [el('strong', { text: 'Next step: ' }), 'Call or message to ask about a viewing. Listings change fast.']),
    el('div', { class: 'pitem__acts' }, [
      planButton('rentals', ref, rentText),
      phone ? el('a', { class: 'go', href: phone.href, text: `Call ${phone.display}` }) : null,
      /^https:\/\//.test(listing.url || '') ? el('a', { class: 'go', href: listing.url, target: '_blank', rel: 'noopener', text: 'View listing' }) : null,
    ]),
  ]);
}

function howToApply(method) {
  const text = method ? plainProgramText(method) : '';
  if (!text) return 'Call to ask how to get on the waitlist.';
  if (/^online$/i.test(text.trim())) return 'Apply online with the property.';
  if (/^(phone|call)$/i.test(text.trim())) return 'Call to ask how to get on the waitlist.';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function waitlistCard({ property, verdict, notes }) {
  const snap = waitlistSnapshot(property);
  const ref = { kind: 'listing', id: `aff-${property.property_id}`, name: property.property_name, snapshot: snap };
  const inPlan = isChosen(plan, 'waitlists', ref.id);
  const phone = phoneLink(property.phone);
  const checked = property.last_checked ? new Date(`${property.last_checked}T12:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : null;
  const where = [property.street_address, property.city].filter(Boolean).join(', ');
  return el('li', { class: 'mcard', 'data-key': `w:${property.property_id}` }, [
    el('div', { class: 'mcard__head' }, [el('h3', { text: property.property_name }), where ? p(where, 'pitem__who') : null]),
    el('div', { class: 'pills' }, [
      // Income unknown or limit unpublished = "Check income", never "fits".
      verdict === 'likely' ? el('span', { class: 'pill pill--ok', text: 'Income likely fits' }) : el('span', { class: 'pill pill--warn', text: 'Check income limit' }),
      el('span', { class: `pill ${property.waitlist_status === 'closed' ? 'pill--grey' : 'pill--plain'}`, text: waitlistLabel(property.waitlist_status) }),
      inPlan ? statusPill(ref) : null,
    ]),
    el('p', { class: 'mcard__line' }, [el('strong', { text: 'Why it’s here: ' }), `Income-restricted building in ${property.county} County${property.total_units ? `, ${property.total_units} units` : ''}`]),
    notes.length ? p(notes.join(' '), 'mcard__line') : null,
    property.waitlist_estimate ? el('p', { class: 'mcard__line' }, [el('strong', { text: 'Wait: ' }), property.waitlist_estimate]) : null,
    el('p', { class: 'mcard__line' }, [el('strong', { text: 'Next step: ' }), howToApply(property.application_method)]),
    checked ? p(`Checked ${checked}.`, 'hint') : null,
    el('div', { class: 'pitem__acts' }, [
      planButton('waitlists', ref, property.property_name),
      phone ? el('a', { class: 'go', href: phone.href, text: `Call ${phone.display}` }) : null,
      snap.url ? el('a', { class: 'go', href: snap.url, target: '_blank', rel: 'noopener', text: 'How to apply' }) : null,
    ]),
  ]);
}

// --- Controls --------------------------------------------------------------------
function tabBar() {
  const counts = {
    rentals: listings === undefined ? '…' : visibleRentals().length,
    waitlists: properties === undefined ? '…' : ['coverage', 'error'].includes(waitlistState({ state: answers.state, properties, matched: 1, visible: 1 })) ? null : visibleWaitlists().length,
    programs: visiblePrograms().length,
  };
  return el('div', { class: 'mtabs', role: 'group', 'aria-label': 'Show' }, TABS.map((t) => el('button', {
    type: 'button',
    class: 'mtab',
    'aria-pressed': filters.tab === t.id ? 'true' : 'false',
    'data-tab': t.id,
    onclick: () => { filters.tab = t.id; render({ keepFocus: `tab:${t.id}` }); say(`Showing ${t.label.toLowerCase()}.`); },
  }, [t.label, counts[t.id] != null ? el('span', { class: 'mtab__n', text: String(counts[t.id]) }) : null])));
}

function check(id, label, value, onChange) {
  const input = el('input', { type: 'checkbox', id });
  input.checked = Boolean(value);
  input.addEventListener('change', () => { onChange(input.checked); render({ keepFocus: `f:${id}` }); });
  return el('label', { class: 'nearby', for: id }, [input, el('span', { text: label })]);
}

function select(id, label, value, options, onChange) {
  const s = el('select', { id }, options.map(([v, text]) => { const o = el('option', { value: v, text }); if (String(v) === String(value)) o.selected = true; return o; }));
  s.addEventListener('change', () => { onChange(s.value); render({ keepFocus: `f:${id}` }); });
  return el('div', { class: 'mfield' }, [el('label', { for: id, text: label }), s]);
}

function nearbyToggle() {
  const nearby = nearbyCounties(answers.state, answers.counties || []);
  if (!nearby.length) return null;
  return check('f-nearby', `Include nearby counties (${nearby.join(', ')})`, answers.nearby === true, (on) => {
    answers.nearby = on;
    rememberAnswer('nearby', on);
    rentals = listings ? screenListings(listings, answers, forCity) : rentals;
    loadRentals(); // the nearby counties' cities are read only when asked for
    loadWaitlists();
  });
}

function filterPanel() {
  const t = filters.tab;
  const fields = [];
  if (t === 'programs' || t === 'recommended') {
    if (t === 'programs') {
      fields.push(select('f-need', 'Need', filters.need, [['all', 'All needs'], ...lines.filter((l) => l.items.length).map((l) => [l.id, l.label])], (v) => { filters.need = v; shown.programs = PAGE; }));
    }
    fields.push(check('f-open', 'Open now only', filters.openNow, (on) => { filters.openNow = on; }));
    fields.push(check('f-likely', 'Likely fits only', filters.likelyOnly, (on) => { filters.likelyOnly = on; }));
  }
  if (t === 'rentals') {
    const input = el('input', { id: 'f-rent', type: 'number', inputmode: 'numeric', min: '0', step: '50', value: filters.maxRent ?? '' });
    input.addEventListener('change', () => { const v = Number(input.value); filters.maxRent = v > 0 ? v : null; shown.rentals = PAGE; render({ keepFocus: 'f:f-rent' }); });
    fields.push(el('div', { class: 'mfield' }, [el('label', { for: 'f-rent', text: 'Rent up to ($ a month)' }), input]));
    fields.push(select('f-beds', 'Bedrooms', filters.bedrooms, [['any', 'Any'], ['0', 'Studio or more'], ['1', '1 or more'], ['2', '2 or more'], ['3', '3 or more']], (v) => { filters.bedrooms = v; shown.rentals = PAGE; }));
    const types = [...new Set(rentals.map((r) => r.listing.type).filter(Boolean))].sort();
    if (types.length > 1) fields.push(select('f-type', 'Type', filters.type, [['any', 'Any type'], ...types.map((x) => [x, x])], (v) => { filters.type = v; shown.rentals = PAGE; }));
  }
  if (t === 'waitlists') {
    fields.push(check('f-wopen', 'Waitlist open only', filters.waitlistOpen, (on) => { filters.waitlistOpen = on; }));
    fields.push(check('f-likely', 'Income likely fits only', filters.likelyOnly, (on) => { filters.likelyOnly = on; }));
  }
  if (t !== 'programs') { const n = nearbyToggle(); if (n) fields.push(n); }
  if (!fields.length) return null;
  const count = activeFilterCount();
  const panel = el('details', { class: 'mfilters', id: 'mfilters' }, [
    el('summary', { text: count ? `Filters (${count} on)` : 'Filters' }),
    el('div', { class: 'mfilters__body' }, fields),
  ]);
  if (filtersOpen ?? window.matchMedia('(min-width: 48rem)').matches) panel.open = true;
  panel.addEventListener('toggle', () => { filtersOpen = panel.open; });
  return panel;
}
let filtersOpen = null;

// --- Sections ----------------------------------------------------------------------
function moreButton(kind, total, label) {
  if (shown[kind] >= total) return null;
  return el('button', {
    type: 'button',
    class: 'ghost mmore',
    text: `Show ${Math.min(PAGE, total - shown[kind])} more ${label}`,
    onclick: () => { const first = shown[kind]; shown[kind] += PAGE; render({ keepFocus: `nth:${kind}:${first}` }); },
  });
}

function list(kind, cards) { return el('ul', { class: 'mlist', 'data-list': kind }, cards); }

function rentalsBody(limit = null) {
  if (listings === undefined) return [p('Looking up rentals…', 'hint'), el('div', { class: 'skel skel--rent', 'aria-hidden': 'true' }, [el('span', { class: 'skel__row' }), el('span', { class: 'skel__row' })])];
  if (listings === null) return [p("Rental listings didn't load just now. Programs and waitlists are unaffected.", 'hint')];
  const rows = visibleRentals();
  if (!rows.length) return [p(rentals.length ? 'No rentals match these filters. Try a higher rent or fewer bedrooms.' : 'No rentals in the listings match your area, budget and size right now.', 'mempty')];
  const n = limit ?? shown.rentals;
  return [list('rentals', rows.slice(0, n).map(rentalCard)), limit ? null : moreButton('rentals', rows.length, 'rentals')];
}

function goTab(id, label) {
  return el('button', { type: 'button', class: 'go', 'data-go': id, text: label, onclick: () => { filters.tab = id; render({ keepFocus: `tab:${id}` }); say(`Showing ${id}.`); } });
}

function waitlistsBody(limit = null) {
  const rows = properties === undefined || properties === null ? [] : visibleWaitlists();
  // Pilot readiness CA-2: no data for a region, a failed load, nothing on
  // file here and filters hiding everything are four different things, and
  // none of them means there is no affordable housing.
  const state = waitlistState({ state: answers.state, properties, matched: waitlists.length, visible: rows.length });
  if (state === 'loading') return [p('Looking up waitlist buildings…', 'hint'), el('div', { class: 'skel', 'aria-hidden': 'true' }, [el('span', { class: 'skel__row' })])];
  if (state === 'coverage') {
    return [el('div', { class: 'mempty mempty--coverage' }, [
      p(WAITLIST_COMING_SOON),
      el('div', { class: 'row' }, [goTab('programs', 'See programs'), goTab('rentals', 'See rentals')]),
    ])];
  }
  if (state === 'error') {
    return [el('div', { class: 'mempty' }, [
      p("Waitlist buildings didn't load just now. Programs and rentals are unaffected."),
      el('button', { type: 'button', class: 'go', text: 'Try again', onclick: () => loadWaitlists() }),
    ])];
  }
  if (state === 'none') {
    return [p(`Toto doesn't have income-restricted buildings on file for ${answers.counties?.length ? `${answers.counties.join(' and ')} County` : 'your area'} yet. That doesn't mean there are none: 211 or your local housing authority can tell you about others.`, 'mempty')];
  }
  if (state === 'filtered') return [p('No buildings match these filters. Turn a filter off to see more.', 'mempty')];
  const n = limit ?? shown.waitlists;
  return [
    limit ? null : p(answers.income == null ? `Add your income to see which buildings fit. ${WAITLIST_NOTE}` : WAITLIST_NOTE, 'hint'),
    list('waitlists', rows.slice(0, n).map(waitlistCard)),
    limit ? null : moreButton('waitlists', rows.length, 'buildings'),
  ];
}

function programsBody() {
  const rows = visiblePrograms();
  if (!rows.length) return [p('No programs match these filters. Turn a filter off to see more.', 'mempty')];
  // A need picked in the filter shows all of it; otherwise lower-relevance
  // resources wait behind a disclosure (MATCH-3, presentation only).
  const { main, others } = filters.need === 'all' ? splitByRelevance(rows, lineOf) : { main: rows, others: [] };
  const out = [];
  if (main.length) out.push(list('programs', main.slice(0, shown.programs).map(programCard)), moreButton('programs', main.length, 'programs'));
  else out.push(p('Nothing here is a close fit for what you asked about yet. The resources below may still help, and 211 can talk it through.', 'mempty'));
  if (others.length) {
    const more = el('details', { class: 'mothers' }, [
      el('summary', { text: `More helpful resources (${others.length})` }),
      p('Services that are less tied to what you asked about, or whose details Toto hasn’t been able to check yet. Contact them to confirm.', 'hint'),
      list('others', others.slice(0, shown.others).map(programCard)),
      moreButton('others', others.length, 'resources'),
    ]);
    if (othersOpen || !main.length) more.open = true;
    more.addEventListener('toggle', () => { othersOpen = more.open; });
    out.push(more);
  }
  return out;
}

function section(id, title, sub, body, seeAll) {
  return el('section', { class: 'msec', 'aria-labelledby': `h-${id}` }, [
    el('div', { class: 'msec__head' }, [
      el('h2', { id: `h-${id}`, text: title }),
      seeAll ? el('button', { type: 'button', class: 'plink', 'data-see': seeAll, text: 'See all', onclick: () => { filters.tab = seeAll; render({ keepFocus: `tab:${seeAll}` }); } }) : null,
    ]),
    sub ? p(sub, 'hint') : null,
    ...body,
  ]);
}

function recommendedBody() {
  // The best step in each need, strongest first (the hub's order), up to three.
  const best = [];
  for (const line of lines) {
    if (line.id === 'rentals') continue;
    const m = line.items.find((x) => (!filters.openNow || openness(x.program).state !== 'closed') && (!filters.likelyOnly || x.verdict === 'likely'));
    if (m) best.push(m);
    if (best.length === 3) break;
  }
  const out = [section('best', 'Best next steps', 'The strongest option for each of your needs.', best.length ? [list('best', best.map(programCard))] : [p('No programs match these filters.', 'mempty')], 'programs')];
  if (answers.help.includes('rental')) out.push(section('rent', answers.maxRent ? `Rentals under ${money(answers.maxRent)}` : 'Rentals near you', null, rentalsBody(3), 'rentals'));
  if (answers.help.includes('rental') || answers.circumstances?.unhoused) out.push(section('wait', 'Waitlist buildings', WAITLIST_NOTE, waitlistsBody(2), 'waitlists'));
  return out;
}

// --- Render ------------------------------------------------------------------------
function render({ keepFocus = null } = {}) {
  const area = [
    answers.counties?.length ? `${answers.counties.join(' and ')} County` : null,
    answers.householdSize ? plural(answers.householdSize, 'person', 'people') : null,
    answers.maxRent ? `rent up to ${money(answers.maxRent)}` : null,
  ].filter(Boolean).join(', ');
  const crisis = pickCrisisLine(screening.results, answers);
  const crisisPhone = crisis && phoneLink(crisis.program.contacts.phone);
  const t = filters.tab;
  const body = t === 'recommended' ? recommendedBody()
    : t === 'rentals' ? [section('all-rent', 'Rentals', answers.maxRent ? `Under your ${money(answers.maxRent)} cap, cheapest first.` : null, rentalsBody())]
    : t === 'waitlists' ? [section('all-wait', 'Waitlist buildings', null, waitlistsBody())]
    : [section('all-prog', 'Programs', 'In Toto’s recommended order: open now and best fit first. Closed programs show when they reopen.', programsBody())];

  main.replaceChildren(...[
    el('div', { class: 'planpage__intro' }, [
      el('h1', { text: 'Your matches' }),
      p(`${area ? `${area}. ` : ''}These may help. Each program makes its own decision.`, 'planpage__meta'),
      el('div', { class: 'row' }, [
        el('a', { class: 'ghost', href: '../plan/', text: 'My plan' }),
        el('a', { class: 'ghost', href: '../hub/', text: 'Change my answers with Toto' }),
      ]),
    ]),
    crisisPhone
      ? el('p', { class: 'sos' }, [el('strong', { text: 'Need help right now? ' }), `${crisis.program.program_name}: `, el('a', { href: crisisPhone.href, text: `Call ${crisisPhone.display}` })])
      : null,
    el('div', { class: 'mbar' }, [tabBar(), filterPanel()].filter(Boolean)),
    el('div', { class: 'mbody' }, body.filter(Boolean)),
    el('p', { class: 'hint planpage__foot' }, ['Details are estimates from public records. Want a person? Call ', el('a', { href: 'tel:211', text: '211' }), '.']),
  ].filter(Boolean));
  main.removeAttribute('aria-busy');
  restoreFocus(keepFocus);
}

function restoreFocus(key) {
  if (!key) return;
  let target = null;
  if (key.startsWith('tab:')) target = main.querySelector(`[data-tab="${key.slice(4)}"]`);
  else if (key.startsWith('f:')) target = main.querySelector(`#${key.slice(2)}`);
  else if (key.startsWith('nth:')) {
    const [, kind, i] = key.split(':');
    target = main.querySelectorAll(`[data-list="${kind}"] > li`)[Number(i)]?.querySelector('h3');
    if (target) target.setAttribute('tabindex', '-1');
  } else target = main.querySelector(`[data-key="${CSS.escape(key)}"] .pitem__acts button`);
  target?.focus();
}

// --- Data --------------------------------------------------------------------------
async function loadRentals() {
  try {
    listings = await fetchListings({ url: HOUSING_API_URL, headers: HOUSING_API_HEADERS, state: answers.state, county: answers.county, cities: areaCities(answers.state, answers.counties || [], CITY_COUNTIES, { nearby: answers.nearby === true }) });
    rentals = screenListings(listings || [], answers, forCity);
  } catch {
    listings = null;
  }
  render();
}

async function loadWaitlists() {
  properties = undefined;
  const area = rentalCounties(answers.state, answers.counties || [], { nearby: answers.nearby === true });
  render();
  const rows = await fetchAffordable(answers.state, area);
  properties = rows;
  waitlists = rows ? screenAffordable(rows, answers, (std, tier, size) => lookupLimit(limits, std, tier, size), area) : [];
  render();
}

function emptyState(text) {
  main.replaceChildren(
    el('h1', { text: 'Your matches' }),
    p(text, 'planpage__meta'),
    el('div', { class: 'row' }, [el('a', { class: 'primary', href: '../hub/', text: 'Tell Toto what you need' })]),
    el('p', { class: 'hint' }, ['Need help right now? Call ', el('a', { href: 'tel:211', text: '211' }), ' any time.']),
  );
  main.removeAttribute('aria-busy');
}

async function boot() {
  renderAccount();
  answers = await readAnswers(user);
  if (!answers) return emptyState('Toto asks a few questions first, about where you live, who lives with you and what you need. Then your matches show here.');
  try {
    const { programs, proportionalStandards } = await fetchProgramCatalogue();
    limits = answers.areaIds?.length ? await fetchLimitRows(answers.areaIds, answers.statewideAreaId).catch(() => null) : null;
    screening = screenAll(programs, answers, (std, tier, size) => lookupLimit(limits, std, tier, size), proportionalStandards);
  } catch {
    return emptyState("Your matches didn't load just now. Check your connection and try again.");
  }
  lines = planLines(screening.results, answers);
  lineOf = new Map();
  for (const line of lines) for (const m of line.items) lineOf.set(m.program.program_id, line.id);
  plan = readPlan();
  filters.maxRent = answers.maxRent ?? null;
  if (user) {
    [applied] = await Promise.all([loadApplied().catch(() => new Map()), mergeSaved(plan, lines)]);
    writePlan(plan);
  }
  render();
  say(`Your matches: ${plural(screening.results.length, 'program')}.`);
  loadRentals();
  loadWaitlists();
}

boot();
