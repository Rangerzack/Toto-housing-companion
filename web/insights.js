// ---------------------------------------------------------------------------
// Result insights: what the matcher's verdicts don't say on their own.
// ---------------------------------------------------------------------------
// matcher.js decides WHO a program may serve. This file reads the rest of a
// program's record to decide what to show FIRST and what to say about it:
//
//   * openness()      — is it taking applications today? Status text goes
//                       stale (EAP read "CLOSED … reopens 2026-10-01" long
//                       after it reopened), so dates in it are read against
//                       today and seasonal windows ("Oct 1 - May 31") are
//                       checked too. A closed program is never hidden: it
//                       sorts last with the date it reopens.
//   * benefitValue()  — a rough dollar figure from max_benefit, for ranking
//                       bigger help ahead of smaller among equals.
//   * isUrgentHelp()  — emergency help, ranked first for someone in crisis.
//   * bundles()       — programs that come with another (an EAP award
//                       unlocks Xcel's discounts; NED vouchers come off the
//                       HCV list), so one application shows as one step.
//   * bestQuestions() — the few questions that would settle the most
//                       "may qualify" programs, best first.
//
// Pure functions, no DOM: the screener, the dashboard and Ask Toto all use
// them through matcher.js, so every surface ranks the same way.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY = 86400000;

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const fmt = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const fmtShort = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function isoDate(text) {
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(text || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function monthIndex(word) {
  return MONTHS.indexOf(String(word || '').slice(0, 3).toLowerCase());
}

// "by December 31, 2026" / "by 12/31/2026": a hard deadline.
function deadline(text) {
  const t = text || '';
  let m = /\bby\s+([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(t);
  if (m && monthIndex(m[1]) >= 0) return new Date(Number(m[3]), monthIndex(m[1]), Number(m[2]));
  m = /\bby\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  if (m) return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  return null;
}

// "Oct 1 - May 31 annually" / "Oct-April": a season that repeats every year.
// Only a window that STARTS with the range counts, so "Program year Oct 1 -
// Sep 30" (all year) and prose that mentions months in passing are ignored.
function season(window) {
  const m = /^\s*([A-Za-z]{3,9})\.?\s*(\d{1,2})?\s*(?:-|–|to|through)\s*([A-Za-z]{3,9})\.?\s*(\d{1,2})?/i.exec(window || '');
  if (!m) return null;
  const from = monthIndex(m[1]);
  const to = monthIndex(m[3]);
  if (from < 0 || to < 0) return null;
  return { from, fromDay: Number(m[2] || 1), to, toDay: m[4] ? Number(m[4]) : null };
}

// The season's next start on or after `today`, and whether today is inside it.
function seasonState(s, today) {
  const y = today.getFullYear();
  const endOf = (year, month, day) => (day ? new Date(year, month, day) : new Date(year, month + 1, 0));
  for (const startYear of [y - 1, y]) {
    const start = new Date(startYear, s.from, s.fromDay);
    const endYear = s.to < s.from || (s.to === s.from && (s.toDay ?? 31) < s.fromDay) ? startYear + 1 : startYear;
    const end = endOf(endYear, s.to, s.toDay);
    if (today >= start && today <= end) return { inSeason: true, end };
  }
  let next = new Date(y, s.from, s.fromDay);
  if (next < today) next = new Date(y + 1, s.from, s.fromDay);
  return { inSeason: false, next };
}

/**
 * Whether a program is taking applications on `today`.
 * @returns {{state: 'open'|'closed'|'unknown', label: string|null, note: string|null, reopens: Date|null}}
 *   label is short (cards); note is a sentence (details), both null when
 *   there is nothing worth saying.
 */
export function openness(program, today = new Date()) {
  const day = startOfDay(today);
  const status = String(program.application_status || '');
  const window = String(program.application_window || '');
  const both = `${status} ${window}`;
  const yearRound = /year[- ]round|continuous|ongoing|rolling/i.test(both);
  const out = (state, label = null, note = null, reopens = null) => ({ state, label, note, reopens });

  // A hard deadline in the record wins over everything else.
  const due = deadline(both);
  if (due) {
    if (day > due) return out('closed', 'Deadline passed', `The deadline on file was ${fmt(due)}. Call to ask whether there is a new one.`);
    const days = Math.round((due - day) / DAY);
    if (days <= 45) return out('open', `Deadline ${fmtShort(due)}`, `Apply by ${fmt(due)}.`);
  }

  if (/^\s*closed/i.test(status)) {
    const reopens = isoDate(/reopen[^.;]*/i.exec(status)?.[0]);
    if (reopens && day < reopens) {
      return out('closed', `Closed now · reopens ${fmtShort(reopens)}`, `Not taking applications right now. It reopens ${fmt(reopens)}.`, reopens);
    }
    if (!reopens) {
      const s = season(window);
      const st = s && seasonState(s, day);
      if (st && !st.inSeason) return out('closed', `Closed now · reopens ${fmtShort(st.next)}`, `Not taking applications right now. It reopens ${fmt(st.next)}.`, st.next);
      // Closed in the middle of its season (funds ran out) or with no season
      // on file: believe the record.
      return out('closed', 'Closed right now', 'Listed as closed. Call to ask when it reopens.');
    }
    // The reopening date has passed, so the "closed" text is out of date;
    // fall through to the season check.
  }

  if (/^\s*(unknown|depends)|\bverify\b/i.test(status)) {
    return out('unknown', 'Call to check it’s open', 'Whether it is taking applications right now isn’t on file. Call before you go.');
  }

  const s = !yearRound || /^\s*closed/i.test(status) ? season(window) : null;
  if (s) {
    const st = seasonState(s, day);
    if (!st.inSeason) {
      return out('closed', `Closed now · reopens ${fmtShort(st.next)}`, `Takes applications ${window.split(/[;(]/)[0].trim()}. Next opening: ${fmt(st.next)}.`, st.next);
    }
    const left = Math.round((st.end - day) / DAY);
    if (left <= 30) return out('open', `Closes ${fmtShort(st.end)}`, `This season’s applications close ${fmt(st.end)}.`);
  }

  if (/beginning of each (calendar )?month/i.test(both)) {
    return out('open', 'Apply early in the month', 'Takes a new batch of applications at the start of each month and closes when it fills.');
  }
  return out('open');
}

/**
 * A rough yearly dollar value from max_benefit, or null when the record
 * gives no dollar figure (percent discounts, case-by-case, not a cash
 * benefit). Used only to order otherwise-equal results.
 */
export function benefitValue(program) {
  const text = String(program.max_benefit || '');
  if (!text || /^\s*(n\/a|not a (cash|financial)|unknown)/i.test(text)) return null;
  // A fund's whole pot ("ECE allocated $45,000 across its three agencies")
  // says nothing about what one household gets.
  if (/allocated|across (its|all|the)|total fund|annual budget/i.test(text)) return null;
  // The first figure is the headline one: "$1,400 max / $200 min", "Deduct
  // up to $6,285/year (single) or $12,570 (joint)".
  const m = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(k\b)?/i.exec(text);
  if (!m) return null;
  let value = Number(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1);
  const often = `${text} ${program.benefit_frequency || ''}`;
  if (/per (month|billing period)|\/\s?mo\b|monthly/i.test(often) && value < 2000) value *= 12;
  return value;
}

const URGENT = /crisis|emergency|eviction|shut-?off|disconnect|shelter|homeless|apply at time of crisis|24\/7|rapid response/i;

/** Emergency help: what someone facing a shutoff or eviction needs first. */
export function isUrgentHelp(program) {
  const crisisRule = String(program.eligibility?.crisis_required || '');
  // "No", "None", "Not required": a crisis rule that says there isn't one.
  const gatesOnCrisis = crisisRule && !/^\s*(no|none|n\/a|not)\b/i.test(crisisRule);
  return URGENT.test([program.program_name, program.application_window].join(' ')) ||
    Boolean(gatesOnCrisis && URGENT.test(crisisRule));
}

// ---------------------------------------------------------------------------
// Bundles
// ---------------------------------------------------------------------------
// Each rule says how to spot a program that comes WITH another one, and how to
// find that other one among the results. Markets write this differently, so
// the rules read the record's own words; a program only bundles when its
// partner is in the same results, never across states.
const BUNDLE_RULES = [
  {
    // Xcel PowerOn, Gas Affordability, the senior discount: "requires a
    // current-season EAP award" / "automatic enrollment upon EAP award".
    child: (p) => /\bEAP award\b/i.test(`${p.application_status} ${p.application_window} ${p.eligibility?.summary || ''}`),
    parent: (p) => /\(EAP\)\s*-\s*Primary/i.test(p.program_name || ''),
    how: 'award',
  },
  {
    // EAP's crisis and furnace-repair components run on the same application.
    child: (p) => /EAP Crisis|Energy Related Repair/i.test(p.program_name || ''),
    parent: (p) => /\(EAP\)\s*-\s*Primary/i.test(p.program_name || ''),
    how: 'same-application',
    sameAdministrator: true,
  },
  {
    // NED vouchers: "No separate application - apply to the HCV waitlist".
    child: (p) => /apply to the HCV waitlist|standard HCV waiting list/i.test(`${p.application_status} ${p.application_window}`),
    parent: (p) => /Housing Choice Voucher/i.test(p.program_name || '') && !/Non-Elderly/i.test(p.program_name || ''),
    how: 'same-application',
    sameAdministrator: true,
  },
];

const HOW_TEXT = {
  award: (parent) => `Comes with an award from ${parent.program_name} — apply there first.`,
  'same-application': (parent) => `Same application as ${parent.program_name}.`,
};

/**
 * Links programs that come with another among `programs`.
 * @returns {Map<string, {parentId: string, how: 'award'|'same-application', note: string}>}
 *   keyed by the child's program_id.
 */
export function bundles(programs) {
  const links = new Map();
  for (const child of programs) {
    for (const rule of BUNDLE_RULES) {
      if (!rule.child(child)) continue;
      const parent = programs.find((p) => p !== child && rule.parent(p) &&
        (p.state_code || null) === (child.state_code || null) &&
        (!rule.sameAdministrator || sameAdmin(p, child)));
      if (!parent) continue;
      links.set(child.program_id, { parentId: parent.program_id, how: rule.how, note: HOW_TEXT[rule.how](parent) });
      break;
    }
  }
  return links;
}

function sameAdmin(a, b) {
  const key = (p) => String(p.administrator || '').toLowerCase().replace(/\(.*$/, '').trim().slice(0, 12);
  return key(a) && key(a) === key(b);
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------
// The answer keys the matcher records against each open check (see `open` in
// evaluateProgram), the question that settles each, and the profile field an
// answer is saved to.
export const QUESTIONS = {
  crisis: { question: 'Are you facing a shutoff, eviction or having to leave your home?', profile_field: 'in_crisis' },
  income: { question: 'About how much does your household earn in a year, before taxes?', profile_field: 'annual_income' },
  utilityAccount: { question: 'Is a utility account (gas or electric) in your name?', profile_field: 'has_utility_account' },
  children: { question: 'Are there children in your home, or is anyone pregnant?', profile_field: 'children_count' },
  disability: { question: 'Does anyone in your home have a disability?', profile_field: 'has_disability' },
  senior: { question: 'Is anyone in your home 60 or older?', profile_field: 'age_range' },
  veteran: { question: 'Has anyone in your home served in the military?', profile_field: 'is_veteran' },
  firstTimeBuyer: { question: 'Would this be your first home purchase?', profile_field: 'is_first_time_buyer' },
};

/**
 * The questions that would settle the most "possible" results, best first.
 * A question SETTLES a program when it is that program's only open item (a
 * yes makes it a likely match); it also counts the programs it TOUCHES.
 * @returns {{key: string, question: string, profile_field: string, settles: number, touches: number}[]}
 */
export function bestQuestions(results, limit = 5) {
  const tally = new Map();
  for (const r of results) {
    if (r.verdict !== 'possible' || !r.open?.length) continue;
    const keys = new Set(r.open.filter(Boolean));
    const askableOnly = r.open.every(Boolean);
    for (const key of keys) {
      if (!QUESTIONS[key]) continue;
      const t = tally.get(key) || { settles: 0, touches: 0 };
      t.touches += 1;
      if (askableOnly && keys.size === 1) t.settles += 1;
      tally.set(key, t);
    }
  }
  return [...tally.entries()]
    .map(([key, t]) => ({ key, ...QUESTIONS[key], ...t }))
    .sort((a, b) => b.settles - a.settles || b.touches - a.touches)
    .slice(0, limit);
}
