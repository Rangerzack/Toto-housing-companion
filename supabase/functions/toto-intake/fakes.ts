// In-memory Store/Files/EmailSender for tests.
import type { Action, Application, Deps, EmailSender, Files, Release, Store } from './intake.ts';
import type { FieldMapRow } from './fill.ts';
import type { Profile } from './values.ts';

export function fakeDeps(opts: { profiles?: Record<string, Profile>; formPdf?: Uint8Array } = {}) {
  const apps = new Map<string, Application>();
  const actions: Action[] = [];
  const files = new Map<string, Uint8Array>();
  const releases = new Map<string, Release>();
  const sent: { to: string; key: string }[] = [];
  const providerKeys = new Set<string>();
  let failNextActionUpdate = false;
  let n = 0;

  const store: Store = {
    getProfile: (u) => Promise.resolve(opts.profiles?.[u] ?? null),
    getProgram: (id) => Promise.resolve(
      id === 'EAP-PH-01'
        ? { program_id: id, program_name: 'Energy Assistance', required_documents: 'Photo ID; Proof of income for the last month; Recent heating bill', phone: '320-555-0100', source_url: 'https://mn.gov/commerce', application_method: 'Mail or drop off the form' }
        : id === 'LINK-1' ? { program_id: id, program_name: 'Online Program', required_documents: null }
        : id === 'PACKET-1' ? { program_id: id, program_name: 'Call-in Program', required_documents: 'Unknown — not published' }
        : id === 'REF-1' ? { program_id: id, program_name: 'Referral Program' }
        : null,
    ),
    getDelivery: (id) => Promise.resolve(
      id === 'EAP-PH-01' ? { route: 'form' as const, form_file: 'mn-energy-programs-application-2025-26.pdf', link_url: null }
        : id === 'LINK-1' ? { route: 'link' as const, form_file: null, link_url: 'https://apply.example/start' }
        : id === 'REF-1' ? { route: 'referral' as const, form_file: null, link_url: null }
        : null,
    ),
    getFieldMap: (): Promise<FieldMapRow[]> => Promise.resolve([
      { pdf_field: 'PrimaryFirstName', profile_field: 'first_name' },
      { pdf_field: 'How many people live in your home', profile_field: 'household_size' },
      { pdf_field: 'Disabled 1', profile_field: 'has_disability:Y|N' },
      { pdf_field: 'PrimarySSN', profile_field: null },
      { pdf_field: 'Home Address Street', profile_field: 'home_street' },
      { pdf_field: 'Home Address City', profile_field: 'home_city' },
      { pdf_field: 'Mailing Address City', profile_field: 'home_city' },
      { pdf_field: 'Sneaky SSN copy', profile_field: 'first_name' },
    ]),
    insertApplication: (a) => {
      const app = { ...a, id: `app-${++n}` } as Application;
      apps.set(app.id, structuredClone(app));
      return Promise.resolve(structuredClone(app));
    },
    getOwnApplication: (u, id) => {
      const app = apps.get(id);
      return Promise.resolve(app && app.user_id === u ? structuredClone(app) : null);
    },
    updateApplication: (id, patch) => {
      apps.set(id, { ...apps.get(id)!, ...patch });
      return Promise.resolve();
    },
    claimAction: (row) => {
      const existing = actions.find((a) => a.application_id === row.application_id && a.action === row.action && a.idempotency_key === row.idempotency_key);
      if (existing) return Promise.resolve({ action: { ...existing }, created: false });
      const action = { ...row, id: `act-${++n}`, status: 'pending' as const };
      actions.push(action);
      return Promise.resolve({ action: { ...action }, created: true });
    },
    updateAction: (id, patch) => {
      if (failNextActionUpdate) { failNextActionUpdate = false; return Promise.reject(new Error('db down')); }
      const a = actions.find((x) => x.id === id)!;
      Object.assign(a, patch);
      return Promise.resolve();
    },
    getRelease: (u) => Promise.resolve(releases.has(u) ? { ...releases.get(u)! } : null),
    saveRelease: (row) => { releases.set(row.user_id, { ...row }); return Promise.resolve(); },
    revokeRelease: (u, at) => { const r = releases.get(u); if (r) r.revoked_at = at; return Promise.resolve(); },
    saveFormAnswers: (u, answers) => {
      opts.profiles ??= {};
      opts.profiles[u] = { ...(opts.profiles[u] ?? {}), form_answers: { ...answers } };
      return Promise.resolve();
    },
  };
  const fileStore: Files = {
    put: (p, pdf) => { files.set(p, pdf); return Promise.resolve(); },
    get: (p) => Promise.resolve(files.get(p)!),
    signedUrl: (p) => Promise.resolve(`https://signed.test/${p}`),
  };
  // Behaves like a provider that honours idempotency keys.
  const email: EmailSender = {
    send: (to, _s, _pdf, _f, key) => {
      if (!providerKeys.has(key)) { providerKeys.add(key); sent.push({ to, key }); }
      return Promise.resolve({ messageId: `msg-${key}` });
    },
  };
  const deps: Deps = {
    store, files: fileStore, email,
    formPdf: () => Promise.resolve(opts.formPdf ?? new Uint8Array()),
  };
  return { deps, apps, actions, files, releases, sent, providerCalls: () => providerKeys, failNextActionUpdate: () => { failNextActionUpdate = true; } };
}
