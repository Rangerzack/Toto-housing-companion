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
  };
}

/** Plain-language labels for the review screen. */
export const VALUE_LABELS: Record<string, string> = {
  first_name: 'First name', last_name: 'Last name', phone: 'Phone', email: 'Email',
  county: 'County', state: 'State', household_size: 'People in your home',
  current_rent: 'Monthly rent', is_renting: 'You rent', is_homeowner: 'You own your home',
  is_veteran: 'Veteran', has_disability: 'Disability in household',
  prefers_email: 'Contact by email',
};
