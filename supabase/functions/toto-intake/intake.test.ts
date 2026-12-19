// Run with: deno test --allow-env --allow-read supabase/functions
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { PDFDocument } from 'npm:pdf-lib@1.17.1';
import { approve, deliver, prepare } from './intake.ts';
import { fakeDeps } from './fakes.ts';
import { HttpError } from '../_shared/http.ts';

const A = { userId: 'user-a', email: 'a@x.test' };
const B = { userId: 'user-b', email: 'b@x.test' };
const profiles = { 'user-a': { first_name: 'Ana', household_size: 3, is_veteran: true, has_disability: false, preferred_counties: ['Stearns'] } };
const eapPdf = await Deno.readFile(new URL('../../../web/forms/mn-energy-programs-application-2025-26.pdf', import.meta.url));

async function status(p: Promise<unknown>): Promise<number> {
  try { await p; return 200; } catch (e) { if (e instanceof HttpError) return e.status; throw e; }
}

async function approved(f: ReturnType<typeof fakeDeps>, program = 'EAP-PH-01') {
  const prep = await prepare(f.deps, A, program);
  await approve(f.deps, A, { application_id: prep.application_id, preview_hash: prep.preview_hash, recipient_email: A.email, idempotency_key: 'approve-key-1' });
  return prep;
}

Deno.test('fills mapped fields on the real Minnesota energy form', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await approved(f);
  assertEquals(prep.preview.form_fill['PrimaryFirstName'], 'Ana');
  assertEquals(prep.preview.form_fill['Disabled 1'], 'N');
  const doc = await PDFDocument.load(f.files.get(`user-a/${prep.application_id}.pdf`)!);
  assertEquals(doc.getForm().getTextField('PrimaryFirstName').getText(), 'Ana');
  assertEquals(doc.getForm().getTextField('How many people live in your home').getText(), '3');
  assertEquals(doc.getForm().getTextField('PrimarySSN').getText(), undefined);
});

Deno.test('leaves sensitive fields blank even when mapped', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await prepare(f.deps, A, 'EAP-PH-01');
  assert(prep.preview.blanks.includes('PrimarySSN'));
  assert(prep.preview.blanks.includes('Sneaky SSN copy'));
  assertEquals(prep.preview.form_fill['Sneaky SSN copy'], undefined);
});

Deno.test('packet when there is no form, with unknown documents dropped', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await approved(f, 'PACKET-1');
  assertEquals(prep.route, 'packet');
  assertEquals(prep.preview.documents, []);
  assert(f.files.get(`user-a/${prep.application_id}.pdf`)!.length > 500);
});

Deno.test('link route puts the online application first', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await prepare(f.deps, A, 'LINK-1');
  assertEquals(prep.route, 'link');
  assertEquals(prep.preview.link, 'https://apply.example/start');
});

Deno.test('direct and referral routes are not available yet', async () => {
  assertEquals(await status(prepare(fakeDeps().deps, A, 'REF-1')), 501);
});

Deno.test('documents are split into a checklist', async () => {
  const prep = await prepare(fakeDeps({ profiles }).deps, A, 'EAP-PH-01');
  assertEquals(prep.preview.documents.length, 3);
});

Deno.test('approve rejects a changed preview', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await prepare(f.deps, A, 'EAP-PH-01');
  assertEquals(await status(approve(f.deps, A, { application_id: prep.application_id, preview_hash: 'different', recipient_email: A.email, idempotency_key: 'approve-key-1' })), 409);
});

Deno.test('approve only to the account email', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await prepare(f.deps, A, 'EAP-PH-01');
  assertEquals(await status(approve(f.deps, A, { application_id: prep.application_id, preview_hash: prep.preview_hash, recipient_email: 'stranger@x.test', idempotency_key: 'approve-key-1' })), 409);
});

Deno.test('approve requires the owner', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await prepare(f.deps, A, 'EAP-PH-01');
  assertEquals(await status(approve(f.deps, B, { application_id: prep.application_id, preview_hash: prep.preview_hash, recipient_email: B.email, idempotency_key: 'approve-key-1' })), 404);
});

Deno.test('deliver requires the owner', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await approved(f);
  assertEquals(await status(deliver(f.deps, B, { application_id: prep.application_id, channel: 'download', idempotency_key: 'download-key' })), 404);
});

Deno.test('deliver before approve is 409', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await prepare(f.deps, A, 'EAP-PH-01');
  assertEquals(await status(deliver(f.deps, A, { application_id: prep.application_id, channel: 'email', idempotency_key: 'email-key-1' })), 409);
});

Deno.test('email goes only to the approved recipient', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await approved(f);
  await deliver(f.deps, A, { application_id: prep.application_id, channel: 'email', idempotency_key: 'email-key-1' });
  assertEquals(f.sent.map((s) => s.to), ['a@x.test']);
});

Deno.test('a retry after the provider sent but before the DB update sends one email', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await approved(f);
  f.failNextActionUpdate();
  await assertRejects(() => deliver(f.deps, A, { application_id: prep.application_id, channel: 'email', idempotency_key: 'email-key-1' }));
  assertEquals(f.sent.length, 1);
  await deliver(f.deps, A, { application_id: prep.application_id, channel: 'email', idempotency_key: 'email-key-1' });
  assertEquals(f.sent.length, 1);
  assertEquals(f.actions.filter((a) => a.action === 'email').map((a) => a.status), ['done']);
});

Deno.test('approving twice with the same preview writes one file', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await approved(f);
  await approve(f.deps, A, { application_id: prep.application_id, preview_hash: prep.preview_hash, recipient_email: A.email, idempotency_key: 'approve-key-1' });
  assertEquals(f.files.size, 1);
  assertEquals(f.actions.filter((a) => a.action === 'approve').length, 1);
});

Deno.test('a key used for one action does not suppress another', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await approved(f);
  await deliver(f.deps, A, { application_id: prep.application_id, channel: 'email', idempotency_key: 'approve-key-1' });
  assertEquals(f.sent.length, 1);
});

Deno.test('save marks the application delivered', async () => {
  const f = fakeDeps({ profiles, formPdf: eapPdf });
  const prep = await approved(f);
  await deliver(f.deps, A, { application_id: prep.application_id, channel: 'save', idempotency_key: 'save-key-01' });
  assertEquals(f.apps.get(prep.application_id)!.status, 'delivered');
});

Deno.test('every intake route requires a signed-in user', async () => {
  const { handler } = await import('./index.ts');
  const { requireUser } = await import('../_shared/auth.ts');
  for (const step of ['prepare', 'approve', 'deliver']) {
    const res = await handler(new Request(`https://fn.test/toto-intake/${step}`, { method: 'POST', body: '{}' }),
      () => fakeDeps().deps, (r) => requireUser(r, { authFetch: () => Promise.reject(new Error('not called')) }));
    assertEquals(res.status, 401);
  }
});

// Found in the 2026-12-18 fill test: the EAP PDF reuses "Veteran 1" for all
// five household rows, and "Rent home" means "do you rent PART of your home
// out". A value written to a shared field lands on every row, so the real map
// must never fill a field that has more than one text widget, nor those two.
Deno.test('the real EAP field map never fills a shared or misleading field', async () => {
  const spec = JSON.parse(await Deno.readTextFile(new URL('../../../data/form_field_maps/mn-energy-programs-application-2025-26.json', import.meta.url)));
  const form = (await PDFDocument.load(eapPdf)).getForm();
  for (const name of Object.keys(spec.fields)) {
    const field = form.getField(name);
    const isChoice = field.constructor.name === 'PDFRadioGroup';
    assert(isChoice || field.acroField.getWidgets().length === 1, `${name} has several widgets`);
  }
  assertEquals(spec.fields['Rent home'], undefined);
  assertEquals(spec.fields['Veteran 1'], undefined);
});
