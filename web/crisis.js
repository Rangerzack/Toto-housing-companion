// Crisis help is read from the PROGRAMME, never from what the person ticked:
// someone fleeing violence at 2am has not necessarily checked a box, and a
// 24/7 line they qualify for must not be hidden because of it (CLAUDE.md).
// Shared by the screener results and the Toto hub.

export const PHONE_RE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;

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

/** The one crisis line worth putting first: a 24/7 line if any, else the first crisis-serving programme with a real phone number. */
export function pickCrisisLine(matches) {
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
