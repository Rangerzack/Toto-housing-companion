// Run with: deno test --allow-env --allow-read supabase/functions
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import { chatTurn, type TurnDeps } from './assistant.ts';
import { runTool, type ToolDeps } from './tools.ts';
import { screen } from './screen.ts';
import { SYSTEM_PROMPT } from './system_prompt.ts';

type Block = { type: string; [k: string]: unknown };
const msg = (content: Block[], stop = 'end_turn') => ({ content, stop_reason: stop } as any);
const text = (t: string) => ({ type: 'text', text: t });
const use = (name: string, input: unknown = {}) => ({ type: 'tool_use', id: `tu_${name}`, name, input });

function harness(script: any[], tools: Partial<ToolDeps> = {}) {
  const requests: any[] = [];
  const logged: string[] = [];
  const stored: string[] = [];
  const toolCalls: { name: string; args: unknown }[] = [];
  let profile: Record<string, unknown> = { state: 'MN', preferred_counties: ['Stearns'], household_size: 3 };
  const base: ToolDeps = {
    getProfile: () => Promise.resolve(profile),
    updateProfile: (f) => { toolCalls.push({ name: 'update_profile', args: f }); profile = { ...profile, ...f }; return Promise.resolve(profile); },
    hasConsent: () => Promise.resolve(true),
    screen: () => Promise.resolve({ results: [] }),
    getProgram: () => Promise.resolve({}),
    prepare: () => Promise.resolve({ application_id: 'app-1' }),
  };
  const deps: TurnDeps = {
    client: { beta: { messages: { create: (p: any) => { requests.push(structuredClone(p)); return Promise.resolve(script.shift()); } } } },
    chat: { history: () => Promise.resolve([]), append: (_r, c) => { stored.push(c); return Promise.resolve(); } },
    tools: { ...base, ...tools },
    log: { info: (e, d) => logged.push(JSON.stringify({ e, ...d })) },
  };
  return { deps, requests, logged, stored, toolCalls };
}

Deno.test('redacts before the model call', async () => {
  const h = harness([msg([text('Thanks.')])]);
  await chatTurn('my ssn is 123-45-6789', h.deps);
  const body = JSON.stringify(h.requests[0]);
  assert(body.includes('[removed]'));
  assertFalse(body.includes('6789'));
});

Deno.test('redacts before logging', async () => {
  const h = harness([msg([text('ok')])]);
  await chatTurn('card 4111111111111111', h.deps);
  assertFalse(h.logged.join(' ').includes('4111'));
});

Deno.test('redacts before storage and tools', async () => {
  const h = harness([
    msg([use('update_profile', { fields: { first_name: 'Ana 123-45-6789' } })], 'tool_use'),
    msg([text('Saved.')]),
  ]);
  await chatTurn('I am Ana, ssn 123-45-6789', h.deps);
  assertFalse(h.stored.join(' ').includes('6789'));
  assertFalse(JSON.stringify(h.toolCalls).includes('6789'));
});

Deno.test('asks for location before screening', async () => {
  const out = await screen({ state: 'MN', preferred_counties: [] }, undefined, {
    catalogue: () => { throw new Error('must not load'); }, limits: () => { throw new Error('must not load'); },
  });
  assertEquals(out, { error: 'county_required' });
  assert(SYSTEM_PROMPT.includes('county_required'));
});

Deno.test('requires consent before screening', async () => {
  let screened = false;
  const out = await runTool('screen', {}, {
    getProfile: () => Promise.resolve({}), updateProfile: () => Promise.resolve({}),
    hasConsent: () => Promise.resolve(false),
    screen: () => { screened = true; return Promise.resolve({ results: [] }); },
    getProgram: () => Promise.resolve({}), prepare: () => Promise.resolve({}),
  });
  assertEquals(JSON.parse(out.content), { error: 'consent_required' });
  assertFalse(screened);
});

Deno.test('get_profile shows only known fields, so the model asks only for the missing ones', async () => {
  const out = await runTool('get_profile', {}, {
    getProfile: () => Promise.resolve({ user_id: 'u', household_size: 3, annual_income: null, preferred_counties: [] }),
    updateProfile: () => Promise.resolve({}), hasConsent: () => Promise.resolve(true),
    screen: () => Promise.resolve({ results: [] }), getProgram: () => Promise.resolve({}), prepare: () => Promise.resolve({}),
  });
  assertEquals(JSON.parse(out.content), { household_size: 3 });
});

Deno.test('get_profile names saved form answers but never shows their values', async () => {
  const out = await runTool('get_profile', {}, {
    getProfile: () => Promise.resolve({ household_size: 3, form_answers: { home_street: '12 Elm St' } }),
    updateProfile: () => Promise.resolve({}), hasConsent: () => Promise.resolve(true),
    screen: () => Promise.resolve({ results: [] }), getProgram: () => Promise.resolve({}), prepare: () => Promise.resolve({}),
  });
  assertEquals(JSON.parse(out.content), { household_size: 3, saved_form_answers: ['home_street'] });
  assert(!out.content.includes('Elm'));
});

Deno.test('update_profile refuses unknown columns', async () => {
  const h = harness([]);
  const out = await runTool('update_profile', { fields: { user_id: 'x' } }, h.deps.tools);
  assert(out.isError);
  assertEquals(h.toolCalls.length, 0);
});

Deno.test('results use the fixed labels, and untested programs are other resources', async () => {
  const programs = [
    { program_id: 'TESTED', program_name: 'Tested', category: 'Utility energy', program_counties: [{ county: 'Stearns', state_code: 'MN' }],
      eligibility: { utility_required: 'Yes' }, verification: { confidence: 'High', last_verified: '2026-10-07' }, forms: [{ has_real_form: true }] },
    { program_id: 'NORULES', program_name: 'No rules', category: 'Utility energy', program_counties: [{ county: 'Stearns', state_code: 'MN' }],
      eligibility: { summary: 'low income' }, contacts: { phone: '320-555-0100' }, forms: [] },
    { program_id: 'LEAD', program_name: 'Range lead', category: 'Utility energy', program_counties: [{ county: 'Stearns', state_code: 'MN' }],
      eligibility: { utility_required: 'Yes' }, verification: { confidence: 'NOT VERIFIED — Range lead' }, forms: [] },
  ];
  const out = await screen({ state: 'MN', preferred_counties: ['Stearns'], support_needs: [], has_utility_account: true }, 'utility', {
    catalogue: () => Promise.resolve({ programs, proportionalStandards: new Set() }), limits: () => Promise.resolve(new Map()),
  });
  assert('results' in out);
  const by = Object.fromEntries(out.results.map((r) => [r.program_id, r]));
  assertEquals(by.TESTED.label, 'Likely eligible');
  assertEquals(by.TESTED.last_verified, '2026-10-07');
  assertEquals(by.NORULES.label, 'Other resources that may help');
  assertEquals(by.NORULES.contact.phone, '320-555-0100');
  assertEquals(by.NORULES.has_form, false);
  assertEquals(by.LEAD.label, 'Other resources that may help');
  assertEquals(by.LEAD.verified, false);
  for (const r of out.results) assert(['Likely eligible', 'May qualify', 'Other resources that may help'].includes(r.label));
});

Deno.test('the prompt never lets the model say "you qualify"', () => {
  assert(SYSTEM_PROMPT.includes('Never tell anyone they qualify'));
  assert(SYSTEM_PROMPT.includes('Eligibility details not on file — contact them to check'));
});

Deno.test('the model has no tool that approves or sends', async () => {
  const { TOOLS } = await import('./tools.ts');
  for (const t of TOOLS) assertFalse(/approve|send|email|deliver|submit/.test(t.name));
});

Deno.test('screen results and prepared applications come back for the UI', async () => {
  const result = { program_id: 'P', program_name: 'P', label: 'May qualify' };
  const h = harness([
    msg([use('screen')], 'tool_use'),
    msg([use('prepare_application', { program_id: 'P' })], 'tool_use'),
    msg([text('Review it below.')]),
  ], { screen: () => Promise.resolve({ results: [result as any] }) });
  const out = await chatTurn('check energy help', h.deps);
  assertEquals(out.reply, 'Review it below.');
  assertEquals(out.results?.length, 1);
  assertEquals(out.application, { application_id: 'app-1' });
});

Deno.test('a refusal gets a safe reply', async () => {
  const h = harness([msg([], 'refusal')]);
  const out = await chatTurn('hello', h.deps);
  assert(out.reply.includes('Annum support'));
});

Deno.test('the assistant route requires a signed-in user', async () => {
  const { handler } = await import('./index.ts');
  const { requireUser } = await import('../_shared/auth.ts');
  const res = await handler(new Request('https://fn.test/toto-assistant', { method: 'POST', body: '{"message":"hi"}' }),
    () => { throw new Error('must not build deps'); }, (r) => requireUser(r, { authFetch: () => Promise.reject(new Error('x')) }));
  assertEquals(res.status, 401);
});

Deno.test('defaults to Haiku and sends no fallback, which Haiku does not support', async () => {
  const h = harness([msg([text('ok')])]);
  await chatTurn('hi', h.deps);
  assertEquals(h.requests[0].model, 'claude-haiku-5-5');
  assertEquals(h.requests[0].fallbacks, undefined);
  assertEquals(h.requests[0].betas, undefined);
});

Deno.test('a Sonnet or Opus override keeps the refusal fallback', async () => {
  const h = harness([msg([text('ok')])]);
  await chatTurn('hi', { ...h.deps, model: 'claude-sonnet-5-5' });
  assertEquals(h.requests[0].model, 'claude-sonnet-5-5');
  assertEquals(h.requests[0].fallbacks, 'default');
  assertEquals(h.requests[0].betas, ['server-side-fallback-2026-07-01']);
});

Deno.test('a program with a fillable-form or online route counts as having a form', async () => {
  const base = { category: 'Utility energy', program_counties: [{ county: 'Stearns', state_code: 'MN' }],
    eligibility: { utility_required: 'Yes' }, verification: { confidence: 'High' }, forms: [{ has_real_form: false }] };
  const programs = [
    { ...base, program_id: 'EAP', program_name: 'EAP' },
    { ...base, program_id: 'WEB', program_name: 'Web' },
    { ...base, program_id: 'PACKET', program_name: 'Packet' },
  ];
  const out = await screen({ state: 'MN', preferred_counties: ['Stearns'], support_needs: [], has_utility_account: true }, 'utility', {
    catalogue: () => Promise.resolve({ programs, proportionalStandards: new Set() }), limits: () => Promise.resolve(new Map()),
    routes: () => Promise.resolve(new Map([['EAP', 'form'], ['WEB', 'link'], ['PACKET', 'packet']])),
  });
  assert('results' in out);
  const by = Object.fromEntries(out.results.map((r) => [r.program_id, r]));
  assertEquals([by.EAP.has_form, by.WEB.has_form, by.PACKET.has_form], [true, true, false]);
});

Deno.test('the prompt asks for plain text, since the chat does not render Markdown', () => {
  assert(SYSTEM_PROMPT.includes('plain text only'));
});

Deno.test('Markdown marks are stripped from replies, since the chat shows plain text', async () => {
  const h = harness([msg([text('## Results\n**8 programs** are `likely`.\n* EAP')])]);
  const out = await chatTurn('hi', h.deps);
  assertEquals(out.reply, 'Results\n8 programs are likely.\n- EAP');
  assertEquals(h.stored.at(-1), out.reply);
});

Deno.test('a consent refusal tells the page to show its consent card', async () => {
  const h = harness([
    msg([use('screen')], 'tool_use'),
    msg([text('Please tap I agree first.')]),
  ], { hasConsent: () => Promise.resolve(false) });
  const out = await chatTurn('check programs', h.deps);
  assertEquals(out.needs_consent, true);
  const ok = harness([msg([use('screen')], 'tool_use'), msg([text('Done.')])]);
  assertEquals((await chatTurn('check programs', ok.deps)).needs_consent, undefined);
});

// --- Phase 4: private answers wait for a tap; plan suggestions are cards ---
Deno.test('private answers are never saved by the model: they come back as one card', async () => {
  const h = harness([
    msg([use('update_profile', { fields: { household_size: 4, has_disability: true } })], 'tool_use'),
    msg([use('update_profile', { fields: { is_veteran: true } })], 'tool_use'),
    msg([text('I can keep that if you tap Save.')]),
  ]);
  const out = await chatTurn('4 of us, my son has a disability, I served', h.deps);
  assertEquals(h.toolCalls.map((c) => c.args), [{ household_size: 4 }]);
  assertEquals(out.actions, [{ type: 'profile', fields: { has_disability: true, is_veteran: true } }]);
});

Deno.test('without consent the model never sees saved private answers', async () => {
  const deps = { getProfile: () => Promise.resolve({ household_size: 3, has_disability: true, in_crisis: false }),
    updateProfile: () => Promise.resolve({}), hasConsent: () => Promise.resolve(false),
    screen: () => Promise.resolve({ results: [] }), getProgram: () => Promise.resolve({}), prepare: () => Promise.resolve({}) };
  assertEquals(JSON.parse((await runTool('get_profile', {}, deps)).content), { household_size: 3 });
  const withConsent = { ...deps, hasConsent: () => Promise.resolve(true) };
  assertEquals(JSON.parse((await runTool('get_profile', {}, withConsent)).content), { household_size: 3, has_disability: true, in_crisis: false });
});

Deno.test('plan suggestions become cards and change nothing themselves', async () => {
  const h = harness([
    msg([use('suggest_plan_add', { program_id: 'ACCESS' }), use('suggest_plan_status', { program_id: 'ACCESS', status: 'contacted', follow_up_on: '2026-12-22', note: 'call back Monday, 541-555-0100' })], 'tool_use'),
    msg([text('Tap to add it.')]),
  ], { getProgram: (id: string) => Promise.resolve(id === 'ACCESS' ? { program_name: 'ACCESS Rental Assistance' } : { error: 'not_found' }) });
  const out = await chatTurn('I called ACCESS, call back Monday', h.deps, { today: '2026-12-19' });
  assertEquals(out.actions, [
    { type: 'plan_add', program_id: 'ACCESS', program_name: 'ACCESS Rental Assistance' },
    { type: 'plan_status', program_id: 'ACCESS', program_name: 'ACCESS Rental Assistance', status: 'contacted', follow_up_on: '2026-12-22', note: 'call back Monday, [removed]' },
  ]);
  assertEquals(h.toolCalls.length, 0);
  assert(h.requests[0].system.startsWith('Today is Saturday, 2026-12-19.'));
});

Deno.test('plan suggestions refuse unknown programs and statuses', async () => {
  const h = harness([], { getProgram: () => Promise.resolve({ error: 'not_found' }) });
  assert((await runTool('suggest_plan_add', { program_id: 'NOPE' }, h.deps.tools)).isError);
  const h2 = harness([], { getProgram: () => Promise.resolve({ program_name: 'X' }) });
  assert((await runTool('suggest_plan_status', { program_id: 'X', status: 'eligible' }, h2.deps.tools)).isError);
});
