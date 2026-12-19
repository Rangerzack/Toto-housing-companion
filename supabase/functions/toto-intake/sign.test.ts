import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { PDFDocument } from 'npm:pdf-lib@1.17.1';
import { approve, checkLocalDate, deliver, prepare, releaseDownload, revokeRelease, signApplication, signRelease } from './intake.ts';
import { fakeDeps } from './fakes.ts';
import { HttpError } from '../_shared/http.ts';
import { RELEASE_VERSION } from './sign.ts';

const A = { userId: 'user-a', email: 'a@x.test' };
const B = { userId: 'user-b', email: 'b@x.test' };
const meta = { ip: '203.0.113.7', userAgent: 'test-agent' };
const eapPdf = await Deno.readFile(new URL('../../../web/forms/mn-energy-programs-application-2025-26.pdf', import.meta.url));
const today = () => { const d = new Date(); return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`; };
// A 1x1 PNG.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function status(p: Promise<unknown>) {
  try { await p; return 200; } catch (e) { if (e instanceof HttpError) return e.status; throw e; }
}

async function approvedApp(f: ReturnType<typeof fakeDeps>, user = A) {
  const prep = await prepare(f.deps, user, 'EAP-PH-01');
  await approve(f.deps, user, { application_id: prep.application_id, preview_hash: prep.preview_hash, recipient_email: user.email, idempotency_key: 'approve-key-1' });
  return prep.application_id;
}

Deno.test('the release needs agreement, a name, today, and a signature', async () => {
  const f = fakeDeps({ formPdf: eapPdf });
  const ok = { agree: true, printed_name: 'Ana Test', local_date: today(), method: 'typed', typed_text: 'Ana Test' };
  assertEquals(await status(signRelease(f.deps, A, { ...ok, agree: false }, meta)), 400);
  assertEquals(await status(signRelease(f.deps, A, { ...ok, printed_name: '' }, meta)), 400);
  assertEquals(await status(signRelease(f.deps, A, { ...ok, local_date: '01/01/2001' }, meta)), 400);
  assertEquals(await status(signRelease(f.deps, A, { ...ok, method: 'drawn', signature_png: 'data:image/png;base64,AAAA' }, meta)), 400);
  await signRelease(f.deps, A, ok, meta);
  const r = f.releases.get('user-a')!;
  assertEquals([r.method, r.release_version, r.ip], ['typed', RELEASE_VERSION, '203.0.113.7']);
  assert(f.files.has('user-a/roi-esignature-release.pdf'));
  assertEquals((await releaseDownload(f.deps, A)).url, 'https://signed.test/user-a/roi-esignature-release.pdf');
  assertEquals(await status(releaseDownload(f.deps, B)), 404);
});

Deno.test('a form cannot be signed until the release is signed', async () => {
  const f = fakeDeps({ formPdf: eapPdf });
  const id = await approvedApp(f);
  assertEquals(await status(signApplication(f.deps, A, { application_id: id, idempotency_key: 'sign-key-1', local_date: today() }, meta)), 428);
});

Deno.test('signing stamps the EAP form, keeps the unsigned copy, and the signed one is what goes out', async () => {
  const f = fakeDeps({ formPdf: eapPdf });
  await signRelease(f.deps, A, { agree: true, printed_name: 'Ana Test', local_date: today(), method: 'drawn', signature_png: PNG }, meta);
  const id = await approvedApp(f);
  const before = f.files.get(`user-a/${id}.pdf`)!;
  await signApplication(f.deps, A, { application_id: id, idempotency_key: 'sign-key-1', local_date: today() }, meta);
  assertEquals(f.files.get(`user-a/${id}.pdf`), before);
  const signed = await PDFDocument.load(f.files.get(`user-a/${id}-signed.pdf`)!);
  assertEquals(signed.getForm().getTextField('PrintName').getText(), 'Ana Test');
  assertEquals(signed.getForm().getTextField('TodaysDate').getText(), today());
  assertEquals(signed.getPageCount(), (await PDFDocument.load(before)).getPageCount() + 1); // audit page
  const out = await deliver(f.deps, A, { application_id: id, channel: 'download', idempotency_key: 'dl-key-01' });
  assertEquals(out.url, `https://signed.test/user-a/${id}-signed.pdf`);
  // Signing again is a no-op, and nobody else can sign it.
  await signApplication(f.deps, A, { application_id: id, idempotency_key: 'sign-key-2', local_date: today() }, meta);
  assertEquals(f.actions.filter((a) => a.action === 'sign').length, 1);
  assertEquals(await status(signApplication(f.deps, B, { application_id: id, idempotency_key: 'sign-key-3', local_date: today() }, meta)), 404);
});

Deno.test('a withdrawn release stops signing', async () => {
  const f = fakeDeps({ formPdf: eapPdf });
  await signRelease(f.deps, A, { agree: true, printed_name: 'Ana Test', local_date: today(), method: 'typed', typed_text: 'Ana Test' }, meta);
  await revokeRelease(f.deps, A);
  const id = await approvedApp(f);
  assertEquals(await status(signApplication(f.deps, A, { application_id: id, idempotency_key: 'sign-key-1', local_date: today() }, meta)), 428);
});

Deno.test('packets are not signed: only filled forms are', async () => {
  const f = fakeDeps({ formPdf: eapPdf });
  await signRelease(f.deps, A, { agree: true, printed_name: 'Ana Test', local_date: today(), method: 'typed', typed_text: 'Ana Test' }, meta);
  const prep = await prepare(f.deps, A, 'PACKET-1');
  await approve(f.deps, A, { application_id: prep.application_id, preview_hash: prep.preview_hash, recipient_email: A.email, idempotency_key: 'approve-key-1' });
  assertEquals(await status(signApplication(f.deps, A, { application_id: prep.application_id, idempotency_key: 'sign-key-1', local_date: today() }, meta)), 409);
});

Deno.test('the local date must be within a day of now', () => {
  const now = new Date('2026-12-18T23:30:00Z');
  assertEquals(checkLocalDate('12/18/2026', now), '12/18/2026');
  assertEquals(checkLocalDate('12/19/2026', now), '12/19/2026');
  assertRejects(() => Promise.resolve().then(() => checkLocalDate('12/25/2026', now)));
});
