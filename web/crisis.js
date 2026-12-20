// Crisis help (zack, 2026-12-20): 211 is shown to everyone on every page; a
// programme's specialised line (a DV hotline, a shelter line) is put first
// only for someone who said they are in a crisis or without stable housing.
// Whether a programme SERVES a crisis is still read from the programme
// (servesCrisis), since markets document it inconsistently.
// Shared by the screener results and the Toto hub.

export const PHONE_RE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;

/**
 * The first real phone number in a free-text contact field, ready for a link.
 * Contact cells hold several numbers, faxes and notes ("541-779-4357;
 * 541-779-2393 (fax)"): joining every digit made dead tel: links. Returns
 * {display, href} or null when there is no number to call.
 */
export function phoneLink(text) {
  const match = String(text ?? '').match(PHONE_RE);
  if (!match) return null;
  const display = match[0].trim();
  const digits = display.replace(/\D/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  return { display, href: `tel:+1${national}` };
}

/** Whether the person said they are in a crisis or without stable housing. */
export function saidCrisis(answers) {
  const c = answers?.circumstances || {};
  return c.crisis === true || c.unhoused === true;
}

const CRISIS_EVIDENCE =
  /homeless|unstably housed|transitional|shelter|crisis|domestic violence|survivor|traffick|eviction|displac|hotline|help ?line/i;

export function servesCrisis(program) {
  const e = program.eligibility || {};
  return CRISIS_EVIDENCE.test(
    [e.crisis_required, e.eligible_tenure, e.summary, program.program_name, program.category]
      .filter(Boolean)
      .join(' '),
  );
}

/**
 * The one crisis line worth putting first, for someone who said crisis or
 * unhoused: a 24/7 line if any, else the first crisis-serving programme with
 * a real phone number. Null for everyone else (211 covers them).
 */
export function pickCrisisLine(matches, answers) {
  if (!saidCrisis(answers)) return null;
  const candidates = matches.filter(
    (m) => servesCrisis(m.program) && m.program.contacts?.phone && PHONE_RE.test(m.program.contacts.phone),
  );
  if (!candidates.length) return null;
  return (
    candidates.find((m) => /24\s*\/?\s*7|24 hour|hotline|helpline/i.test(
      `${m.program.contacts.intake_hours || ''} ${m.program.program_name}`,
    )) || candidates[0]
  );
}
