// Intake: prepare -> approve -> deliver.
//
//   prepare  builds a preview from the person's profile and the program's
//            delivery route and stores it as a draft application.
//   approve  is bound to the exact preview (its hash) and to the recipient
//            shown on the review screen; it renders the file FROM THE STORED
//            PREVIEW, so what was approved is what is produced.
//   deliver  download / email / save. Each has its own action row and its own
//            idempotency key: a retry repeats nothing, and a key used for one
//            action never suppresses another.
//
// Every call is scoped to the session user; an application that belongs to
// someone else is indistinguishable from one that does not exist (404).
import { HttpError, canonicalJson, sha256 } from '../_shared/http.ts';
import { ANSWER_FIELDS, cleanAnswers, profileValues, VALUE_LABELS, type Profile } from './values.ts';
import { plan, fillForm, type FieldMapRow } from './fill.ts';
import { buildPacket } from './packet.ts';
import { RELEASE_TEXT, RELEASE_TITLE, RELEASE_VERSION, isPng, releasePdf, sha256Bytes, signForm, type SignatureInput } from './sign.ts';

export type Route = 'direct' | 'referral' | 'form' | 'link' | 'packet';

export interface Program {
  program_id: string;
  program_name: string;
  application_method?: string | null;
  required_documents?: string | null;
  source_url?: string | null;
  phone?: string | null;
}

export interface Application {
  id: string;
  user_id: string;
  program_id: string;
  program_name: string;
  route: Route;
  status: 'draft' | 'approved' | 'delivered';
  preview: Preview;
  preview_hash: string;
  approved_hash?: string | null;
  approved_recipient?: string | null;
  approved_at?: string | null;
  file_path?: string | null;
  signed_file_path?: string | null;
  signed_at?: string | null;
}

/** The person's "ROI and E-signature release" (one per person). */
export interface Release {
  user_id: string;
  printed_name: string;
  method: 'drawn' | 'typed';
  typed_text: string | null;
  image_path: string | null;
  release_version: string;
  release_sha256: string;
  pdf_path: string;
  signed_at: string;
  ip: string | null;
  user_agent: string | null;
  revoked_at: string | null;
}

export interface RequestMeta { ip: string | null; userAgent: string | null }

export interface Action {
  id: string;
  application_id: string;
  action: 'approve' | 'download' | 'email' | 'save' | 'sign';
  idempotency_key: string;
  status: 'pending' | 'done' | 'failed';
  recipient?: string | null;
  provider_message_id?: string | null;
}

export interface Preview {
  program_id: string;
  program_name: string;
  route: Route;
  form_file: string | null;
  fields: Record<string, string>; // review-screen label -> value
  form_fill: Record<string, string>; // pdf field -> value (form route)
  blanks: string[];
  /** Questions the form needs that the person can answer here and keep (ANSWER_FIELDS). */
  ask?: { key: string; label: string }[];
  documents: string[];
  link: string | null;
  contact: { phone: string | null; website: string | null; how_to_apply: string | null };
}

export interface Store {
  getProfile(userId: string): Promise<Profile | null>;
  getProgram(programId: string): Promise<Program | null>;
  getDelivery(programId: string): Promise<{ route: Route; form_file: string | null; link_url: string | null } | null>;
  getFieldMap(formFile: string): Promise<FieldMapRow[]>;
  insertApplication(app: Omit<Application, 'id'>): Promise<Application>;
  /** Only ever returns the application if it belongs to userId. */
  getOwnApplication(userId: string, id: string): Promise<Application | null>;
  updateApplication(id: string, patch: Partial<Application>): Promise<void>;
  /** Inserts, or returns the existing row for the same (application, action, key). */
  claimAction(row: Omit<Action, 'id' | 'status'>): Promise<{ action: Action; created: boolean }>;
  updateAction(id: string, patch: Partial<Action>): Promise<void>;
  getRelease(userId: string): Promise<Release | null>;
  /** Replaces any earlier release for the same person. */
  saveRelease(row: Release): Promise<void>;
  revokeRelease(userId: string, at: string): Promise<void>;
  /** Replaces the profile's form_answers (creating the profile row if needed). */
  saveFormAnswers(userId: string, answers: Record<string, string>): Promise<void>;
}

export interface Files {
  put(path: string, pdf: Uint8Array): Promise<void>; // upsert
  get(path: string): Promise<Uint8Array>;
  signedUrl(path: string): Promise<string>;
}

export interface EmailSender {
  send(to: string, subject: string, pdf: Uint8Array, filename: string, idempotencyKey: string): Promise<{ messageId: string }>;
}

export interface Deps {
  store: Store;
  files: Files;
  email: EmailSender;
  formPdf(formFile: string): Promise<Uint8Array>;
}

export function splitDocuments(text: string | null | undefined): string[] {
  if (!text) return [];
  if (/^\s*(unknown|n\/a|not published)/i.test(text)) return [];
  return text.split(/;|\n|•/).map((s) => s.trim().replace(/^[-*]\s*/, '')).filter((s) => s.length > 1);
}

const KEY_RE = /^[A-Za-z0-9_-]{8,200}$/;
function checkKey(key: unknown): string {
  if (typeof key !== 'string' || !KEY_RE.test(key)) throw new HttpError(400, 'A valid idempotency_key is required.');
  return key;
}

export async function prepare(deps: Deps, user: { userId: string; email: string | null }, programId: unknown) {
  if (typeof programId !== 'string' || !programId) throw new HttpError(400, 'program_id is required.');
  const program = await deps.store.getProgram(programId);
  if (!program) throw new HttpError(404, 'No such program.');
  const delivery = (await deps.store.getDelivery(programId)) ?? { route: 'packet' as Route, form_file: null, link_url: null };
  if (delivery.route === 'direct' || delivery.route === 'referral') {
    throw new HttpError(501, 'Sending applications directly is not available yet.');
  }
  const profile = (await deps.store.getProfile(user.userId)) ?? {};
  const values = profileValues(profile, user.email);

  const fields: Record<string, string> = {};
  for (const [key, label] of Object.entries(VALUE_LABELS)) {
    const v = values[key];
    if (v != null && v !== '') fields[label] = typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v;
  }

  let form_fill: Record<string, string> = {};
  let blanks: string[] = [];
  let ask: string[] = [];
  if (delivery.route === 'form' && delivery.form_file) {
    ({ fill: form_fill, blanks, ask } = plan(await deps.store.getFieldMap(delivery.form_file), values));
  }

  const preview: Preview = {
    program_id: program.program_id,
    program_name: program.program_name,
    route: delivery.route,
    form_file: delivery.route === 'form' ? delivery.form_file : null,
    fields,
    form_fill,
    blanks,
    ask: ask.map((key) => ({ key, label: ANSWER_FIELDS[key].label })),
    documents: splitDocuments(program.required_documents),
    link: delivery.route === 'link' ? delivery.link_url : null,
    contact: { phone: program.phone ?? null, website: program.source_url ?? null, how_to_apply: program.application_method ?? null },
  };
  const preview_hash = await sha256(canonicalJson(preview));
  const app = await deps.store.insertApplication({
    user_id: user.userId, program_id: program.program_id, program_name: program.program_name,
    route: delivery.route, status: 'draft', preview, preview_hash,
  });
  return { application_id: app.id, route: delivery.route, preview, preview_hash };
}

/**
 * The person typed answers on a draft's review screen. They are saved to the
 * profile (form_answers) so no later form asks again, and the draft is
 * prepared afresh with them filled in. An empty answer removes a saved one.
 */
export async function saveAnswers(
  deps: Deps,
  user: { userId: string; email: string | null },
  body: { application_id?: unknown; answers?: unknown },
) {
  const answers = cleanAnswers(body.answers);
  if (!answers || !Object.keys(answers).length) throw new HttpError(400, 'Those answers could not be saved. Check them and try again.');
  const app = await deps.store.getOwnApplication(user.userId, String(body.application_id ?? ''));
  if (!app) throw new HttpError(404, 'No such application.');
  if (app.status !== 'draft') throw new HttpError(409, 'This application was already approved.');
  const profile = (await deps.store.getProfile(user.userId)) ?? {};
  const saved: Record<string, string> = {};
  for (const [k, v] of Object.entries(profile.form_answers ?? {})) {
    if (ANSWER_FIELDS[k] && typeof v === 'string' && v) saved[k] = v;
  }
  for (const [k, v] of Object.entries(answers)) {
    if (v == null) delete saved[k];
    else saved[k] = v;
  }
  await deps.store.saveFormAnswers(user.userId, saved);
  return await prepare(deps, user, app.program_id);
}

async function render(deps: Deps, preview: Preview): Promise<Uint8Array> {
  if (preview.route === 'form' && preview.form_file) {
    return await fillForm(await deps.formPdf(preview.form_file), preview.form_fill);
  }
  return await buildPacket({
    program_name: preview.program_name,
    link: preview.link,
    fields: preview.fields,
    documents: preview.documents,
    contact: preview.contact,
    note: preview.route === 'packet' ? 'No application form on file. Contact the program to apply.' : null,
  });
}

const sameEmail = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

export async function approve(
  deps: Deps,
  user: { userId: string; email: string | null },
  body: { application_id?: unknown; preview_hash?: unknown; recipient_email?: unknown; idempotency_key?: unknown },
) {
  const key = checkKey(body.idempotency_key);
  const app = await deps.store.getOwnApplication(user.userId, String(body.application_id ?? ''));
  if (!app) throw new HttpError(404, 'No such application.');
  if (body.preview_hash !== app.preview_hash) throw new HttpError(409, 'The preview changed. Review it again before approving.');
  // Toto only emails the account's own verified address: an approval can
  // never turn it into a way to send files to someone else.
  if (!sameEmail(String(body.recipient_email ?? ''), user.email)) {
    throw new HttpError(409, 'Files can only be sent to the email on your account.');
  }
  if (app.status !== 'draft') {
    if (app.approved_hash === body.preview_hash && sameEmail(app.approved_recipient, user.email)) {
      return { file_path: app.file_path };
    }
    throw new HttpError(409, 'This application was already approved.');
  }
  const { action } = await deps.store.claimAction({ application_id: app.id, action: 'approve', idempotency_key: key, recipient: user.email });
  const file_path = `${user.userId}/${app.id}.pdf`;
  await deps.files.put(file_path, await render(deps, app.preview));
  await deps.store.updateApplication(app.id, {
    status: 'approved', approved_hash: app.preview_hash, approved_recipient: user.email,
    approved_at: new Date().toISOString(), file_path,
  });
  await deps.store.updateAction(action.id, { status: 'done' });
  return { file_path };
}

export async function deliver(
  deps: Deps,
  user: { userId: string },
  body: { application_id?: unknown; channel?: unknown; idempotency_key?: unknown },
) {
  const key = checkKey(body.idempotency_key);
  const channel = body.channel;
  if (channel !== 'download' && channel !== 'email' && channel !== 'save') throw new HttpError(400, 'Unknown channel.');
  const app = await deps.store.getOwnApplication(user.userId, String(body.application_id ?? ''));
  if (!app) throw new HttpError(404, 'No such application.');
  if (app.status === 'draft' || !app.file_path || !app.approved_recipient) throw new HttpError(409, 'Approve the application first.');

  // A signed copy, when there is one, is the one that goes out.
  const filePath = app.signed_file_path ?? app.file_path;
  const { action, created } = await deps.store.claimAction({
    application_id: app.id, action: channel, idempotency_key: key,
    recipient: channel === 'email' ? app.approved_recipient : null,
  });

  if (channel === 'download') {
    const url = await deps.files.signedUrl(filePath);
    if (action.status !== 'done') await deps.store.updateAction(action.id, { status: 'done' });
    return { ok: true, url };
  }
  if (channel === 'save') {
    if (action.status !== 'done') await deps.store.updateAction(action.id, { status: 'done' });
    if (app.status !== 'delivered') await deps.store.updateApplication(app.id, { status: 'delivered' });
    return { ok: true };
  }
  // Email, exactly once. The action row exists before the provider is called,
  // and the provider gets the same idempotency key on every attempt, so a
  // retry after the provider sent but before this row was marked done cannot
  // produce a second email.
  if (!created && action.status === 'done') return { ok: true };
  const pdf = await deps.files.get(filePath);
  const { messageId } = await deps.email.send(
    app.approved_recipient, `Your application packet: ${app.program_name}`, pdf,
    `${app.program_name.replace(/[^A-Za-z0-9]+/g, '-')}.pdf`, `${app.id}:email:${key}`,
  );
  await deps.store.updateAction(action.id, { status: 'done', provider_message_id: messageId });
  if (app.status !== 'delivered') await deps.store.updateApplication(app.id, { status: 'delivered' });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// E-signatures (see sign.ts)
// ---------------------------------------------------------------------------
const RELEASE_DAYS = 365;
const MAX_SIGNATURE_CHARS = 400_000; // base64 PNG data URL

/** "MM/DD/YYYY" as the person's device shows today; must be within a day of now. */
export function checkLocalDate(raw: unknown, now = new Date()): string {
  const m = typeof raw === 'string' ? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw) : null;
  if (!m) throw new HttpError(400, 'A date (MM/DD/YYYY) is required.');
  const t = Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), 12);
  if (Math.abs(t - now.getTime()) > 36 * 3600 * 1000) throw new HttpError(400, 'That date is not today.');
  return raw as string;
}

function readSignature(body: { method?: unknown; signature_png?: unknown; typed_text?: unknown }): SignatureInput {
  if (body.method === 'typed') {
    const text = typeof body.typed_text === 'string' ? body.typed_text.trim() : '';
    if (text.length < 2 || text.length > 100) throw new HttpError(400, 'Type your full name to sign.');
    return { method: 'typed', text };
  }
  if (body.method === 'drawn') {
    const raw = typeof body.signature_png === 'string' ? body.signature_png : '';
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(raw);
    if (!m || raw.length > MAX_SIGNATURE_CHARS) throw new HttpError(400, 'Draw your signature to sign.');
    const png = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
    if (!isPng(png)) throw new HttpError(400, 'Draw your signature to sign.');
    return { method: 'drawn', png };
  }
  throw new HttpError(400, 'Choose to draw or type your signature.');
}

export function releaseIsActive(r: Release | null, now = new Date()): r is Release {
  return !!r && !r.revoked_at && r.release_version === RELEASE_VERSION &&
    now.getTime() - new Date(r.signed_at).getTime() < RELEASE_DAYS * 86400 * 1000;
}

export async function signRelease(
  deps: Deps, user: { userId: string; email: string | null },
  body: { printed_name?: unknown; agree?: unknown; local_date?: unknown; method?: unknown; signature_png?: unknown; typed_text?: unknown },
  meta: RequestMeta,
) {
  if (body.agree !== true) throw new HttpError(400, 'Tick the box to agree to the release.');
  const printedName = typeof body.printed_name === 'string' ? body.printed_name.trim() : '';
  if (printedName.length < 2 || printedName.length > 100) throw new HttpError(400, 'Enter your full name.');
  const localDate = checkLocalDate(body.local_date);
  const sig = readSignature(body);
  const signedAt = new Date().toISOString();
  const releaseSha = await sha256(RELEASE_TEXT.join('\n'));
  const pdf = await releasePdf(sig, {
    printedName, email: user.email, signedAt, localDate, ip: meta.ip, userAgent: meta.userAgent,
    documentSha256: releaseSha, title: `${RELEASE_TITLE} (version ${RELEASE_VERSION})`,
  });
  const pdf_path = `${user.userId}/roi-esignature-release.pdf`;
  await deps.files.put(pdf_path, pdf);
  let image_path: string | null = null;
  if (sig.method === 'drawn') {
    image_path = `${user.userId}/signature.png`;
    await deps.files.put(image_path, sig.png);
  }
  await deps.store.saveRelease({
    user_id: user.userId, printed_name: printedName, method: sig.method,
    typed_text: sig.method === 'typed' ? sig.text : null, image_path,
    release_version: RELEASE_VERSION, release_sha256: releaseSha, pdf_path, signed_at: signedAt,
    ip: meta.ip, user_agent: meta.userAgent, revoked_at: null,
  });
  return { signed_at: signedAt, release_version: RELEASE_VERSION };
}

export async function revokeRelease(deps: Deps, user: { userId: string }) {
  const r = await deps.store.getRelease(user.userId);
  if (!r || r.revoked_at) return { ok: true };
  await deps.store.revokeRelease(user.userId, new Date().toISOString());
  return { ok: true };
}

export async function releaseDownload(deps: Deps, user: { userId: string }) {
  const r = await deps.store.getRelease(user.userId);
  if (!r) throw new HttpError(404, 'No release on file.');
  return { url: await deps.files.signedUrl(r.pdf_path) };
}

export async function signApplication(
  deps: Deps, user: { userId: string; email: string | null },
  body: { application_id?: unknown; idempotency_key?: unknown; local_date?: unknown },
  meta: RequestMeta,
) {
  const key = checkKey(body.idempotency_key);
  const app = await deps.store.getOwnApplication(user.userId, String(body.application_id ?? ''));
  if (!app) throw new HttpError(404, 'No such application.');
  if (app.status === 'draft' || !app.file_path) throw new HttpError(409, 'Approve the application first.');
  if (app.route !== 'form') throw new HttpError(409, 'Only filled forms can be signed.');
  if (app.signed_file_path) return { signed_at: app.signed_at };
  const release = await deps.store.getRelease(user.userId);
  if (!releaseIsActive(release)) throw new HttpError(428, 'Sign the ROI and E-signature release first.');
  const localDate = checkLocalDate(body.local_date);

  const { action } = await deps.store.claimAction({ application_id: app.id, action: 'sign', idempotency_key: key, recipient: null });
  const sig: SignatureInput = release.method === 'drawn' && release.image_path
    ? { method: 'drawn', png: await deps.files.get(release.image_path) }
    : { method: 'typed', text: release.typed_text ?? release.printed_name };
  const unsigned = await deps.files.get(app.file_path);
  const signedAt = new Date().toISOString();
  const signed = await signForm(unsigned, app.preview.form_file, sig, {
    printedName: release.printed_name, email: user.email, signedAt, localDate,
    ip: meta.ip, userAgent: meta.userAgent, documentSha256: await sha256Bytes(unsigned),
    title: app.program_name, releaseSignedAt: release.signed_at,
  });
  const signed_file_path = `${user.userId}/${app.id}-signed.pdf`;
  await deps.files.put(signed_file_path, signed);
  await deps.store.updateApplication(app.id, { signed_file_path, signed_at: signedAt });
  await deps.store.updateAction(action.id, { status: 'done' });
  return { signed_at: signedAt };
}
