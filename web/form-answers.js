// Shared by the site (profile page, Ask Toto review) and the toto-intake
// function (supabase/functions/toto-intake/values.ts), like release-text.js.
/**
 * Answers a form asks for that matching never needs (addresses, landlord,
 * utility companies). Typed once on a review screen, saved to the profile's
 * form_answers, and filled into every later form that maps the same key.
 * Nothing sensitive belongs here: no SSN, birth date or account number.
 */
export const ANSWER_FIELDS = {
  middle_initial: { label: 'Middle initial', max: 1 },
  home_street: { label: 'Home street address', max: 100 },
  home_apt: { label: 'Home apartment or unit', max: 20 },
  home_city: { label: 'Home city', max: 60 },
  home_zip: { label: 'Home ZIP code', max: 10 },
  mailing_street: { label: 'Mailing street address (if different)', max: 100 },
  mailing_apt: { label: 'Mailing apartment or unit', max: 20 },
  mailing_city: { label: 'Mailing city', max: 60 },
  mailing_state: { label: 'Mailing state', max: 2 },
  mailing_zip: { label: 'Mailing ZIP code', max: 10 },
  primary_language: { label: 'Language you speak at home', max: 40 },
  housing_years: { label: 'Years at this address', max: 3 },
  housing_months: { label: 'Months at this address (beyond whole years)', max: 2 },
  landlord_name: { label: 'Landlord name', max: 80 },
  landlord_phone: { label: 'Landlord phone', max: 20 },
  landlord_street: { label: 'Landlord street address', max: 100 },
  landlord_apt: { label: 'Landlord suite or unit', max: 20 },
  landlord_city: { label: 'Landlord city', max: 60 },
  landlord_state: { label: 'Landlord state', max: 2 },
  landlord_zip: { label: 'Landlord ZIP code', max: 10 },
  heat_vendor: { label: 'Heating company', max: 80 },
  electric_vendor: { label: 'Electric company', max: 80 },
};
