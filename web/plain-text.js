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

// Research working notes that reached applicant-facing cells (pilot
// readiness OR-3 / MN-4 / CA-3): instructions to the researcher ("VERIFY with
// administrator", "verify current number", "Do not refer as open"), where a
// figure was found ("(Rangefinder: ...)", "(org site did not render)") and
// guesses ("; likely proof of income per typical intake"). They are removed
// for display only; the stored record keeps them for internal verification.
const VERIFY_CLAUSE = /\s*(?:[-–—;,]\s*)?\b(?:VERIFY|verify)\b(?:\s+(?:exact|current|the)\b)?[^.;()]*?(?:\b(?:administrator|program|provider|number|hours|list|quoting|[A-Z][A-Za-z]+)\b[^.;()]*?)?(?=[.;()]|$)\.?/g;
const PROVENANCE = /\s*\((?=[^)]*(?:likely|see |Rangefinder|Range API|did not render|last modified|page live|research|unverified|obfuscated|per [A-Z][^)]*page|\b20\d\d-\d\d-\d\d\b))[^)]*\)/gi;
const GUESS = /\s*[;,]\s*likely\b[^.;]*/gi;
const DO_NOT_REFER = /\bdo not refer\b/i;

const SHOUTED_CONFIRM = /\s*(?:^|[-–—;,]\s*)CONFIRM\b(?:\s+under\b[^.;]*)?\s*[-–—:]?\s*/g;
const SOURCE_TAG = /\s*[-–—]\s*Range API\s*$|\bRange API lists\b/g;

function scrubWorkingNotes(text) {
  if (DO_NOT_REFER.test(text)) return 'Contact the program to check whether they are taking applications.';
  return text
    .replace(/\bunknown\s*[-–—]\s*not published\b/gi, 'not published')
    .replace(/\bNOT RELIABLY VERIFIED\b/g, 'not confirmed')
    .replace(SOURCE_TAG, (m) => (/lists/.test(m) ? 'Listed as offering' : ''))
    .replace(/;\s*unverified\.?$/i, '. Not yet verified.')
    .replace(SHOUTED_CONFIRM, (m) => (/^\s*$/.test(m.replace(/CONFIRM.*/, '')) && m.trimStart().startsWith('CONFIRM') ? '' : ' '))
    .replace(PROVENANCE, '')
    .replace(GUESS, '')
    .replace(VERIFY_CLAUSE, '')
    .replace(/\s+this pass\b/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;])/g, '$1')
    .replace(/(\S)\(/g, '$1 (')
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s;,:–—-]+$/g, '')
    .trim();
}

export function plainProgramText(text) {
  if (!text) return text;
  return scrubResearchNotes(scrubWorkingNotes(String(text))).replace(LIMIT, (whole, approxA, op, approxB, pct, measure) => {
    const operator = op ? OPERATORS[op.replace(/\s+/g, '')] : '';
    const about = approxA || approxB ? 'about ' : '';
    return [operator, `${about}${pct}% of ${MEASURES[measure]}`].filter(Boolean).join(' ');
  });
}

// "Unknown — not published", "Not stated in public materials", "N/A", "Not
// published as a dollar figure - ...": the research's way of saying a fact is
// missing. The lead is dropped; anything said after it is kept.
const UNKNOWN_LEAD = /^(?:unknown(?:\s+locally)?|not\s+(?:published|stated|confirmed|listed)(?:\s+in\s+public\s+materials)?(?:\s+as\s+an?\s+[^-–—;:(]+?)?|n\/a|none\s+published|tbd)\b\s*(?:[-–—;:,.]\s*|(?=\()|$)/i;
const STILL_UNKNOWN = /^(?:unknown|not\s+(?:published|stated|confirmed)|n\/a|tbd)?[\s.]*$|\bnot published\b|\bnot confirmed\b/i;

// What to say instead, per kind of fact: honest that Toto doesn't have it,
// and what the person can do. Nothing here states a fact about a program.
export const MISSING_FACT = {
  benefit: 'Benefit amounts vary. Contact the program to learn what assistance may be available.',
  documents: 'Ask the program which documents to bring.',
  hours: null,
  status: 'Contact the program to check whether they are taking applications.',
  waitlist: 'Ask the program about current wait times.',
  frequency: null,
  method: 'Contact the program to ask how to apply.',
  summary: 'Contact the program to check who it serves.',
};

const sentence = (t) => {
  const s = t.replace(/^must\s+/i, '').trim();
  return s ? `${s[0].toUpperCase()}${s.slice(1)}${/[.!?)]$/.test(s) ? '' : '.'}` : s;
};

/**
 * Programme text as an applicant should read it: plainProgramText(), plus a
 * kind-specific next step in place of "Unknown" / "Not published" (null when
 * the fact is better left unsaid, like unknown hours). Display only.
 * kind: benefit | documents | hours | status | waitlist | frequency | method | summary
 */
export function applicantText(text, kind) {
  if (text == null || String(text).trim() === '') return null;
  const fallback = kind in MISSING_FACT ? MISSING_FACT[kind] : null;
  // A figure the research itself says not to quote yet is not shown.
  if (/before quoting/i.test(String(text))) return fallback;
  const plain = plainProgramText(String(text)).trim();
  const lead = plain.match(UNKNOWN_LEAD);
  if (!lead) return plain || fallback;
  const rest = plain.slice(lead[0].length).trim().replace(/^\((.*)\)\.?$/, '$1').trim();
  if (!rest || STILL_UNKNOWN.test(rest)) return fallback;
  // "Not published - determined case by case" is a fact about the benefit:
  // there is no set amount. N/A leads ("N/A — free") just drop the N/A.
  if (kind === 'benefit' && !/^n\/a/i.test(lead[0])) return `Not a set amount: ${rest.replace(/[.]?$/, '.')}`;
  return sentence(rest);
}
