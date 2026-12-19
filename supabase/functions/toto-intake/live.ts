// Production wiring for intake: PostgREST, Storage, Resend.
import { eq, serviceRest, type Rest } from '../_shared/rest.ts';
import type { Action, Application, Deps, EmailSender, Program, Release, Store } from './intake.ts';
import type { FieldMapRow } from './fill.ts';
import type { Profile } from './values.ts';

const FORMS_BASE = Deno.env.get('FORMS_BASE_URL') ?? 'https://rangerzack.github.io/Toto-housing-companion/forms/';

export function liveStore(rest: Rest): Store {
  return {
    async getProfile(userId) {
      return (await rest.select<Profile>('profiles', `user_id=${eq(userId)}&limit=1`))[0] ?? null;
    },
    async getProgram(id) {
      const rows = await rest.select<Program & { contacts: { phone: string | null } | null }>(
        'programs', `program_id=${eq(id)}&is_active=eq.true&select=program_id,program_name,application_method,required_documents,source_url,contacts(phone)&limit=1`);
      const row = rows[0];
      return row ? { ...row, phone: row.contacts?.phone ?? null } : null;
    },
    async getDelivery(id) {
      return (await rest.select<{ route: Application['route']; form_file: string | null; link_url: string | null }>(
        'program_delivery', `program_id=${eq(id)}&select=route,form_file,link_url`))[0] ?? null;
    },
    getFieldMap(formFile) {
      return rest.select<FieldMapRow>('form_field_map', `form_file=${eq(formFile)}&select=pdf_field,profile_field`);
    },
    async insertApplication(app) {
      return (await rest.insert<Application>('applications', app))[0];
    },
    async getOwnApplication(userId, id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      return (await rest.select<Application>('applications', `id=${eq(id)}&user_id=${eq(userId)}&limit=1`))[0] ?? null;
    },
    updateApplication(id, patch) {
      return rest.update('applications', `id=${eq(id)}`, patch);
    },
    async claimAction(row) {
      const inserted = await rest.insert<Action>('application_actions', row,
        { onConflict: 'application_id,action,idempotency_key', ignoreDuplicates: true });
      if (inserted.length) return { action: inserted[0], created: true };
      const existing = await rest.select<Action>('application_actions',
        `application_id=${eq(row.application_id)}&action=${eq(row.action)}&idempotency_key=${eq(row.idempotency_key)}`);
      return { action: existing[0], created: false };
    },
    updateAction(id, patch) {
      return rest.update('application_actions', `id=${eq(id)}`, { ...patch, updated_at: new Date().toISOString() });
    },
    async getRelease(userId) {
      return (await rest.select<Release>('signature_releases', `user_id=${eq(userId)}&limit=1`))[0] ?? null;
    },
    async saveRelease(row) {
      await rest.insert('signature_releases', row, { onConflict: 'user_id' });
    },
    revokeRelease(userId, at) {
      return rest.update('signature_releases', `user_id=${eq(userId)}`, { revoked_at: at });
    },
    async saveFormAnswers(userId, answers) {
      await rest.insert('profiles', { user_id: userId, form_answers: answers }, { onConflict: 'user_id' });
    },
  };
}

// Resend honours the Idempotency-Key header for 24 hours.
export function resendSender(apiKey = Deno.env.get('RESEND_API_KEY') ?? '', from = Deno.env.get('EMAIL_FROM') ?? ''): EmailSender {
  return {
    async send(to, subject, pdf, filename, idempotencyKey) {
      if (!apiKey || !from) throw new Error('Email is not configured (RESEND_API_KEY, EMAIL_FROM).');
      let binary = '';
      for (const b of pdf) binary += String.fromCharCode(b);
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey.slice(0, 256) },
        body: JSON.stringify({
          from, to: [to], subject,
          text: 'Your application packet from Toto is attached. Toto prepares applications; the program decides eligibility.',
          attachments: [{ filename, content: btoa(binary) }],
        }),
      });
      if (!res.ok) throw new Error(`email provider returned ${res.status}`);
      return { messageId: (await res.json()).id };
    },
  };
}

export function liveDeps(): Deps {
  const rest = serviceRest();
  return {
    store: liveStore(rest),
    files: {
      put: (p, data) => rest.storagePut('applications', p, data, p.endsWith('.png') ? 'image/png' : 'application/pdf'),
      get: (p) => rest.storageGet('applications', p),
      signedUrl: (p) => rest.storageSign('applications', p, 600),
    },
    email: resendSender(),
    async formPdf(file) {
      if (!/^[a-z0-9-]+\.pdf$/.test(file)) throw new Error('bad form file');
      const res = await fetch(new URL(file, FORMS_BASE));
      if (!res.ok) throw new Error(`form fetch ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}
