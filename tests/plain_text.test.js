// Run with: deno test tests/
import { assertEquals } from 'jsr:@std/assert@1';
import { plainProgramText } from '../web/plain-text.js';

Deno.test('income-limit shorthand reads as plain words', () => {
  assertEquals(
    plainProgramText('Jackson County renter; household income <=80% AMI; behind on rent'),
    'Jackson County renter; household income up to 80% of area median income; behind on rent',
  );
  assertEquals(
    plainProgramText('Very low-income household (~<=50% AMI); passes HAJC screening'),
    'Very low-income household (up to about 50% of area median income); passes HAJC screening',
  );
  assertEquals(plainProgramText('income <= 200% FPL'), 'income up to 200% of the federal poverty level');
  assertEquals(plainProgramText('at or below 60% SMI'), 'at or below 60% of state median income');
  assertEquals(plainProgramText('≥30% of AMI'), 'at least 30% of area median income');
});

Deno.test('text without shorthand and empty values pass through unchanged', () => {
  assertEquals(plainProgramText('Behind on rent or facing eviction'), 'Behind on rent or facing eviction');
  assertEquals(plainProgramText(''), '');
  assertEquals(plainProgramText(null), null);
  assertEquals(plainProgramText('Rent up to $1,200 (50% off)'), 'Rent up to $1,200 (50% off)');
});

// Pilot readiness OR-3 / MN-4 / CA-3: research working notes become words an
// applicant can use, without inventing anything. Cases are real cells from
// the live catalogue (2026-12-21).
import { applicantText, MISSING_FACT } from '../web/plain-text.js';

Deno.test('"Unknown" and "Not published" become an honest next step for that kind of fact', () => {
  assertEquals(applicantText('Unknown — not published', 'benefit'), MISSING_FACT.benefit);
  assertEquals(MISSING_FACT.benefit, 'Benefit amounts vary. Contact the program to learn what assistance may be available.');
  assertEquals(applicantText('Not stated in public materials - VERIFY with administrator', 'documents'), 'Ask the program which documents to bring.');
  assertEquals(applicantText('Unknown - verify.', 'waitlist'), 'Ask the program about current wait times.');
  assertEquals(applicantText('Unknown — not published (org site did not render)', 'status'), 'Contact the program to check whether they are taking applications.');
  assertEquals(applicantText('Not stated in public materials - VERIFY with administrator', 'hours'), null);
});

Deno.test('what the research did say is kept, in plain words', () => {
  assertEquals(applicantText('Not published - determined case by case based on need and available funding', 'benefit'),
    'Not a set amount: determined case by case based on need and available funding.');
  assertEquals(applicantText('Not stated in public materials - VERIFY with administrator (amount and frequency determined case-by-case, subject to available charitable funds)', 'benefit'),
    'Not a set amount: amount and frequency determined case-by-case, subject to available charitable funds.');
  assertEquals(applicantText('N/A — free', 'benefit'), 'Free.');
  assertEquals(applicantText('Unknown — application completed by coordinator', 'documents'), 'Application completed by coordinator.');
  assertEquals(applicantText('UNKNOWN locally - must call Diocese of St. Cloud parishes to find an active conference', 'status'),
    'Call Diocese of St. Cloud parishes to find an active conference.');
  assertEquals(applicantText('Photo ID, current utility bill/disconnection notice, proof of income - VERIFY exact list with administrator', 'documents'),
    'Photo ID, current utility bill/disconnection notice, proof of income');
  assertEquals(applicantText('By appointment - VERIFY current hours with administrator', 'hours'), 'By appointment');
  assertEquals(applicantText('Up to $500 once a year', 'benefit'), 'Up to $500 once a year');
});

Deno.test('instructions to researchers, sources and guesses never reach the applicant', () => {
  const out = [
    applicantText('Not stated in public materials - VERIFY with administrator; likely proof of hardship/income per typical municipal utility crisis fund intake', 'documents'),
    applicantText('Do not refer as open. Re-check after 2026-10-12 contractor enrollment.', 'waitlist'),
    applicantText('Email (address obfuscated on page - Unknown) or mail to Anaheim Public Utilities', 'method'),
    applicantText('Unknown — not confirmed (Rangefinder: 541-878-2702)', 'status'),
    applicantText('Call (949) 809-5700 (EFA/case management) — Range API', 'method'),
  ].join(' | ');
  for (const leak of [/verify/i, /likely/i, /do not refer/i, /obfuscated/i, /rangefinder/i, /range api/i, /re-check/i]) {
    if (leak.test(out)) throw new Error(`${leak} leaked: ${out}`);
  }
});

Deno.test('a figure the research says not to quote yet is not shown', () => {
  assertEquals(applicantText('CalOptima: no cap published. Provider statement: one-time up to $5,000 (Korean Community Services CalAIM page, 2026-10-07) - VERIFY with CalOptima before quoting', 'benefit'), MISSING_FACT.benefit);
});

Deno.test('empty cells stay empty', () => {
  assertEquals(applicantText(null, 'benefit'), null);
  assertEquals(applicantText('   ', 'documents'), null);
});
