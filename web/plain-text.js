// Display-only rewording of research shorthand in programme text.
//
// The matrices are written by researchers ("household income <=80% AMI",
// "~<=50% AMI", "<=200% FPL"). That is exact but unreadable for the people
// Toto serves, so the UI rewrites the shorthand as it renders. The stored
// data and everything the matcher reads stay untouched. No DOM: testable alone.

const MEASURES = {
  AMI: 'area median income',
  MFI: 'area median income',
  SMI: 'state median income',
  FPL: 'the federal poverty level',
  FPG: 'the federal poverty guidelines',
};

// [~][<=|>=|<|>|≤|≥] N% MEASURE   e.g. "~<=50% AMI", "<= 80% AMI", "≤200% FPL"
const LIMIT = /(~\s*)?(?:(<\s*=|>\s*=|≤|≥|<|>)\s*)?(~\s*)?(\d{1,3}(?:\.\d+)?)\s*%\s*(?:of\s+)?(AMI|MFI|SMI|FPL|FPG)\b/g;

const OPERATORS = {
  '<=': 'up to', '≤': 'up to', '<': 'under',
  '>=': 'at least', '≥': 'at least', '>': 'over',
};

// Research notes that reached the data: "CONFLICT: A vs B", "CONFLICT
// unresolved.", "... read by research agent". The disagreement is real and
// worth knowing, but in words a person can use, ending with what to do.
const CONFLICT_DONE = /\bCONFLICT\b:?\s*(?:unresolved|recorded|noted)\b\.?/gi;
const CONFLICT = /\bCONFLICT\b:?\s*/g;
const AGENT_SENTENCE = /[^.;,]*\bresearch agent\b[^.;,]*[.;]?/gi;
const CONFIRM = 'Confirm with the program.';

function scrubResearchNotes(text) {
  if (!/\bCONFLICT\b|research agent/i.test(text)) return text;
  const cleaned = text
    .replace(CONFLICT_DONE, '')
    .replace(AGENT_SENTENCE, '')
    .replace(CONFLICT, 'Sources differ: ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s.;,:-]+|[\s;,:-]+$/g, '')
    .trim();
  if (!cleaned || /^Sources differ:\s*\.?$/.test(cleaned)) return 'Confirm the details with the program.';
  return /confirm with the program/i.test(cleaned) ? cleaned : `${cleaned.replace(/[.]?$/, '.')} ${CONFIRM}`;
}

export function plainProgramText(text) {
  if (!text) return text;
  return scrubResearchNotes(String(text)).replace(LIMIT, (whole, approxA, op, approxB, pct, measure) => {
    const operator = op ? OPERATORS[op.replace(/\s+/g, '')] : '';
    const about = approxA || approxB ? 'about ' : '';
    return [operator, `${about}${pct}% of ${MEASURES[measure]}`].filter(Boolean).join(' ');
  });
}
