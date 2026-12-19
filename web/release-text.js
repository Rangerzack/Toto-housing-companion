// The "ROI and E-signature release" wording. One copy, shared by the site
// (profile and Ask Toto show it) and the toto-intake function (which stamps it
// into the signed PDF and records its hash), so what people read is exactly
// what they sign. Change the text => change RELEASE_VERSION, and everyone is
// asked to sign again.
//
// Draft wording (2026-12-18): have it reviewed before real applicants sign.
export const RELEASE_VERSION = '2026-12-18';
export const RELEASE_TITLE = 'ROI and E-signature release';
export const RELEASE_TEXT = [
  'Release of information. I allow Annum (Toto) to share the information in my Annum profile, and the documents I approve in Toto, with the assistance programs I choose to apply to, only so they can review my application. Toto never sends anything without my approval of that exact document.',
  'Electronic signature. I agree to sign documents electronically. When I click "Sign" on a document I have reviewed in Toto, my signature below is placed on that document and has the same effect as signing it by hand. Each document needs its own click.',
  'This release lasts one year from the date I sign it. I can withdraw it at any time on my profile; that stops future sharing and signing but does not undo documents already sent. I can ask any program for a paper form instead.',
];
