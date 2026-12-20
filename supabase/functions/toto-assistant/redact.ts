// Redaction runs on every user message BEFORE it is stored, logged, handed
// to a tool or sent to Claude. Toto never needs these numbers: programs
// collect them directly, on their own forms.
export const REMOVED = '[removed]';

function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

const SSN = /\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/g;
// 13-19 digits, optionally grouped by spaces or dashes.
const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;
// "routing 123456789", "account number: 000123456", "acct #12345678"
const BANK = /\b(routing|account|acct)(\s*(number|no\.?|num|#))?\s*[:#]?\s*\d[\d -]{3,}\d/gi;
// "password is hunter2", "my pin: 1234"
const SECRET = /\b(password|passcode|pin)\b(\s*(is|:|=))\s*\S+/gi;

// Phone numbers with separators or brackets ("541-555-0100", "(541) 555 0100").
// Programs' own numbers come from the record, never from what people type.
const PHONE = /(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/g;
// A birth date after a word that says so ("born 3/4/1980", "DOB: 1980-03-04",
// "my birthday is March 4, 1980"). Toto needs an age band, never a date.
const BIRTH = /\b(born(?:\s+on)?|dob|d\.o\.b\.?|date of birth|birth ?day(?:\s+is)?)\s*[:\-]?\s*(?:\d{1,4}[\/.-]\d{1,2}[\/.-]\d{1,4}|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})/gi;

export function redact(text: string): string {
  return text
    .replace(BIRTH, (m, word) => `${word} ${REMOVED}`)
    .replace(BANK, (m, word) => `${word} ${REMOVED}`)
    .replace(SECRET, (m, word) => `${word} ${REMOVED}`)
    .replace(CARD, (m) => (luhn(m.replace(/\D/g, '')) ? REMOVED : m))
    .replace(SSN, REMOVED)
    .replace(PHONE, REMOVED);
}

/** Redacts every string inside a JSON-like value. */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map(redactDeep) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)])) as T;
  }
  return value;
}
