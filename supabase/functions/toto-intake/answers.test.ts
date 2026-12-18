// Run with: deno test --allow-env --allow-read supabase/functions
// Answers typed on a review screen are kept on the profile for the next form.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { PDFDocument } from 'npm:pdf-lib@1.17.1';
import { approve, prepare, saveAnswers } from './intake.ts';
import { fakeDeps } from './fakes.ts';
import { cleanAnswers } from './values.ts';
import { HttpError } from '../_shared/http.ts';

const A = { userId: 'user-a', email: 'a@x.test' };
const B = { userId: 'user-b', email: 'b@x.test' };
const eapPdf = await Deno.readFile(new URL('../../../web/forms/mn-energy-programs-application-2025-26.pdf', import.meta.url));
const fresh = () => fakeDeps({ profiles: { 'user-a': { first_name: 'Ana', household_size: 3 } }, formPdf: eapPdf });

async function status(p: Promise<unknown>): Promise<number> {
  try { await p; return 200; } catch (e) { if (e instanceof HttpError) return e.status; throw e; }
}

Deno.test('a form asks for the answers it can keep, once per answer', async () => {
  const prep = await prepare(fresh().deps, A, 'EAP-PH-01');
  assertEquals(prep.preview.ask?.map((a) => a.key), ['home_street', 'home_city']);
  assert(!prep.preview.blanks.includes('Home Address Street'));
  assert(prep.preview.blanks.includes('PrimarySSN'));
});

Deno.test('typed answers are saved to the profile and fill this form and the next', async () => {
  const f = fresh();
  const first = await prepare(f.deps, A, 'EAP-PH-01');
  const next = await saveAnswers(f.deps, A, { application_id: first.application_id, answers: { home_street: ' 12  Elm St ', home_city: 'St. Cloud' } });
  assertEquals(next.preview.form_fill['Home Address Street'], '12 Elm St');
  assertEquals(next.preview.form_fill['Mailing Address City'], 'St. Cloud');
  assertEquals(next.preview.ask, []);
  assertEquals(next.preview.fields['Home city'], 'St. Cloud');
  assert(next.preview_hash !== first.preview_hash);

  // The next application starts with them already filled in.
  const later = await prepare(f.deps, A, 'EAP-PH-01');
  assertEquals(later.preview.form_fill['Home Address Street'], '12 Elm St');
  await approve(f.deps, A, { application_id: later.application_id, preview_hash: later.preview_hash, recipient_email: A.email, idempotency_key: 'approve-key-ans' });
  const doc = await PDFDocument.load(f.files.get(`user-a/${later.application_id}.pdf`)!);
  assertEquals(doc.getForm().getTextField('Home Address City').getText(), 'St. Cloud');
});

Deno.test('an empty answer removes a saved one; other saved answers stay', async () => {
  const f = fresh();
  const p1 = await prepare(f.deps, A, 'EAP-PH-01');
  await saveAnswers(f.deps, A, { application_id: p1.application_id, answers: { home_street: '12 Elm St', home_city: 'St. Cloud' } });
  const p2 = await prepare(f.deps, A, 'EAP-PH-01');
  const p3 = await saveAnswers(f.deps, A, { application_id: p2.application_id, answers: { home_street: '' } });
  assertEquals(p3.preview.ask?.map((a) => a.key), ['home_street']);
  assertEquals(p3.preview.form_fill['Home Address City'], 'St. Cloud');
});

Deno.test('answers are refused for unknown keys, sensitive keys, long values, others\' or approved drafts', async () => {
  const f = fresh();
  const p = await prepare(f.deps, A, 'EAP-PH-01');
  assertEquals(await status(saveAnswers(f.deps, A, { application_id: p.application_id, answers: { ssn: '123' } })), 400);
  assertEquals(await status(saveAnswers(f.deps, A, { application_id: p.application_id, answers: { first_name: 'X' } })), 400);
  assertEquals(await status(saveAnswers(f.deps, A, { application_id: p.application_id, answers: { home_zip: '1'.repeat(11) } })), 400);
  assertEquals(await status(saveAnswers(f.deps, A, { application_id: p.application_id, answers: {} })), 400);
  assertEquals(await status(saveAnswers(f.deps, B, { application_id: p.application_id, answers: { home_city: 'X' } })), 404);
  await approve(f.deps, A, { application_id: p.application_id, preview_hash: p.preview_hash, recipient_email: A.email, idempotency_key: 'approve-key-ans2' });
  assertEquals(await status(saveAnswers(f.deps, A, { application_id: p.application_id, answers: { home_city: 'X' } })), 409);
});

Deno.test('cleanAnswers strips control characters and keeps only known keys', () => {
  assertEquals(cleanAnswers({ home_city: 'St.\u0000 Cloud\n' }), { home_city: 'St. Cloud' });
  assertEquals(cleanAnswers({ nope: 'x' }), null);
  assertEquals(cleanAnswers(['x']), null);
});
