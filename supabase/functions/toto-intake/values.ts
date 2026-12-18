// Profile -> the values a form or packet may carry.
//
// Only these keys exist. Anything sensitive (SSN, account numbers, birth
// dates) has no key here, so no field map can ever reach it.
export interface Profile {
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  contact_preference?: string | null;
  household_size?: number | null;
  housing_status?: string | null;
  current_rent?: number | string | null;
  preferred_counties?: string[] | null;
  state?: string | null;
  is_veteran?: boolean | null;
  has_disability?: boolean | null;
  annual_income?: number | string | null;
  /** Answers typed on a form's review screen, kept for the next form. Keys: ANSWER_FIELDS. */
  form_answers?: Record<string, unknown> | null;
}

// The catalog of answers a form may keep (labels and length limits) lives in
// web/form-answers.js, so the profile page and the function agree on it.
import { ANSWER_FIELDS as CATALOG } from '../../../web/form-answers.js';
export const ANSWER_FIELDS: Record<string, { label: string; max: number }> = CATALOG;

/** Cleans typed answers: known keys only, trimmed, length-capped. Empty means "remove". */
export function cleanAnswers(input: unknown): Record<string, string | null> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const spec = ANSWER_FIELDS[k];
    if (!spec) return null;
    if (v == null) { out[k] = null; continue; }
    if (typeof v !== 'string') return null;
    // deno-lint-ignore no-control-regex
    const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (t.length > spec.max) return null;
    out[k] = t === '' ? null : t;
  }
  return out;
}

export type Values = Record<string, string | boolean | null>;

export function profileValues(profile: Profile, email: string | null): Values {
  const p = profile ?? {};
  const str = (v: unknown) => (v == null || v === '' ? null : String(v));
  return {
    first_name: str(p.first_name),
    last_name: str(p.last_name),
    phone: str(p.phone),
    email: str(email),
    county: str(p.preferred_counties?.[0]),
    state: str(p.state),
    household_size: str(p.household_size),
    current_rent: p.current_rent == null ? null : String(Math.round(Number(p.current_rent))),
    is_renting: p.housing_status == null ? null : p.housing_status === 'renting',
    is_homeowner: p.housing_status == null ? null : p.housing_status === 'homeowner',
    is_veteran: p.is_veteran ?? null,
    has_disability: p.has_disability ?? null,
    prefers_email: p.contact_preference == null ? null : p.contact_preference === 'email',
    ...savedAnswers(p.form_answers),
  };
}

function savedAnswers(raw: unknown): Values {
  const out: Values = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(ANSWER_FIELDS)) {
    const v = (raw as Record<string, unknown>)[key];
    if (typeof v === 'string' && v.trim()) out[key] = v.trim();
  }
  return out;
}

/** Plain-language labels for the review screen. */
export const VALUE_LABELS: Record<string, string> = {
  first_name: 'First name', last_name: 'Last name', phone: 'Phone', email: 'Email',
  county: 'County', state: 'State', household_size: 'People in your home',
  current_rent: 'Monthly rent', is_renting: 'You rent', is_homeowner: 'You own your home',
  is_veteran: 'Veteran', has_disability: 'Disability in household',
  prefers_email: 'Contact by email',
  ...Object.fromEntries(Object.entries(ANSWER_FIELDS).map(([k, v]) => [k, v.label])),
};
