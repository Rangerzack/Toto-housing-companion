// Tools the assistant may call. Every tool acts as the session user; none
// accepts a user id, and none can approve or send anything.
import type Anthropic from 'npm:@anthropic-ai/sdk@1.22.0';
import { redactDeep } from './redact.ts';
import type { ScreenInsights, ScreenResult } from './screen.ts';

// The profile columns the assistant may write. Everything else — user_id,
// profile_completed, timestamps — is refused.
export const WRITABLE_PROFILE_FIELDS = [
  'first_name', 'last_name', 'phone', 'contact_preference', 'age_range',
  'household_size', 'adults_count', 'children_count', 'is_pregnant',
  'housing_status', 'at_risk_of_homelessness', 'current_rent', 'state',
  'preferred_counties', 'annual_income', 'income_period', 'employment_status',
  'is_veteran', 'has_disability', 'is_first_time_buyer', 'has_utility_account',
  'in_crisis', 'support_needs', 'bedrooms_needed',
] as const;

// Private details (zack, 2026-12-20, "tap only for private details"): the
// model may propose these but never saves them. They come back to the app as
// a card the person taps; everything else in WRITABLE_PROFILE_FIELDS saves
// straight away. Without consent the model never sees their saved values.
export const PRIVATE_PROFILE_FIELDS = ['has_disability', 'in_crisis', 'is_veteran', 'is_pregnant', 'at_risk_of_homelessness'] as const;
const isPrivate = (k: string) => (PRIVATE_PROFILE_FIELDS as readonly string[]).includes(k);

// The nine plan statuses (web/hub/plan.js STATUSES, migration 0024).
export const PLAN_STATUSES = ['saved', 'not_started', 'preparing', 'contacted', 'submitted', 'waitlist', 'follow_up', 'approved', 'not_approved'] as const;

// What the app shows as a card for the person to tap. The model can only
// suggest; the app writes, as the person, after the tap.
export type Action =
  | { type: 'profile'; fields: Record<string, unknown> }
  | { type: 'plan_add'; program_id: string; program_name: string }
  | { type: 'plan_status'; program_id: string; program_name: string; status: string; follow_up_on?: string; note?: string; contact?: string };

export const TOOLS: Anthropic.Tool[] = [
  {
    name: 'get_profile',
    description: 'Read what the person has already told Annum (non-empty fields only). Call this before asking questions so you never re-ask a saved answer.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'update_profile',
    description: `Save answers the person gave. Only these fields: ${WRITABLE_PROFILE_FIELDS.join(', ')}. ${PRIVATE_PROFILE_FIELDS.join(', ')} are private: they are NOT saved by this tool; the app shows the person a card to confirm them, so say you can keep it if they tap Save, never that it is saved. annual_income is yearly gross dollars (multiply monthly by 12). state is OR or MN. preferred_counties is a list of county names without "County". housing_status is one of renting, homeowner, buying, unhoused, staying-with-others, transitional, other. age_range is one of under-25, 25-54, 55-59, 60-61, 62-64, 65-plus.`,
    input_schema: {
      type: 'object',
      properties: { fields: { type: 'object', description: 'Field name to value.' } },
      required: ['fields'],
      additionalProperties: false,
    },
  },
  {
    name: 'screen',
    description: 'Run Annum\'s rules check on the saved profile. Returns programs labelled "Likely eligible", "May qualify" or "Other resources that may help", or an error: county_required or consent_required.',
    input_schema: {
      type: 'object',
      properties: { domain: { type: 'string', enum: ['utility', 'rental', 'staying', 'buying'], description: 'Optional kind of help to focus on.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'get_program',
    description: 'Details for one program from a screen result: documents to bring, how it receives applications, and contact details.',
    input_schema: {
      type: 'object',
      properties: { program_id: { type: 'string' } },
      required: ['program_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'suggest_plan_add',
    description: 'Offer to add one program from a screen result to the person\'s housing plan. The app shows an "Add to my plan" card; nothing is added until they tap it.',
    input_schema: {
      type: 'object',
      properties: { program_id: { type: 'string' } },
      required: ['program_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'suggest_plan_status',
    description: `Offer to update a program in the person's plan when they tell you what they did (called them, sent the form, got on a waitlist). status is one of ${PLAN_STATUSES.join(', ')}. follow_up_on is a date YYYY-MM-DD if they mention when to follow up. The app shows a card; nothing changes until they tap Save.`,
    input_schema: {
      type: 'object',
      properties: {
        program_id: { type: 'string' },
        status: { type: 'string', enum: [...PLAN_STATUSES] },
        follow_up_on: { type: 'string', description: 'YYYY-MM-DD' },
        note: { type: 'string', description: 'A short note in the person\'s words, under 200 characters.' },
        contact: { type: 'string', description: 'Who they talked to, if they said.' },
      },
      required: ['program_id', 'status'],
      additionalProperties: false,
    },
  },
  {
    name: 'prepare_application',
    description: 'Prepare an application for one program the person chose. The app shows them a review screen to approve; nothing is sent by this tool.',
    input_schema: {
      type: 'object',
      properties: { program_id: { type: 'string' } },
      required: ['program_id'],
      additionalProperties: false,
    },
  },
];

export interface ToolDeps {
  getProfile(): Promise<Record<string, unknown>>;
  updateProfile(fields: Record<string, unknown>): Promise<Record<string, unknown>>;
  hasConsent(): Promise<boolean>;
  screen(profile: Record<string, unknown>, domain?: string): Promise<{ error: 'county_required' } | { results: ScreenResult[]; insights?: ScreenInsights }>;
  getProgram(id: string): Promise<unknown>;
  prepare(id: string): Promise<unknown>;
}

export interface ToolOutcome {
  content: string;
  isError?: boolean;
  results?: ScreenResult[];
  insights?: ScreenInsights;
  application?: unknown;
  action?: Action;
}

const nonEmpty = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row ?? {}).filter(([k, v]) =>
    v != null && v !== '' && !(Array.isArray(v) && !v.length) && !['user_id', 'created_at', 'updated_at'].includes(k)));

// Saved form answers (addresses, landlord) only matter to forms, which the
// intake function fills itself: the model sees which ones are saved, never
// their values, so it doesn't re-ask them and they never enter a prompt.
function forModel(row: Record<string, unknown>, consented = true) {
  const { form_answers, ...rest } = row ?? {};
  const out = nonEmpty(rest);
  if (!consented) for (const k of PRIVATE_PROFILE_FIELDS) delete out[k];
  const saved = form_answers && typeof form_answers === 'object' ? Object.keys(form_answers) : [];
  return saved.length ? { ...out, saved_form_answers: saved } : out;
}

export async function runTool(name: string, input: any, deps: ToolDeps): Promise<ToolOutcome> {
  switch (name) {
    case 'get_profile':
      return { content: JSON.stringify(forModel(await deps.getProfile(), await deps.hasConsent())) };
    case 'update_profile': {
      const fields = input?.fields;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
        return { content: 'fields must be an object', isError: true };
      }
      const refused = Object.keys(fields).filter((k) => !(WRITABLE_PROFILE_FIELDS as readonly string[]).includes(k));
      if (refused.length) return { content: `Not allowed: ${refused.join(', ')}`, isError: true };
      const clean = redactDeep(fields) as Record<string, unknown>;
      const now = Object.fromEntries(Object.entries(clean).filter(([k]) => !isPrivate(k)));
      const later = Object.fromEntries(Object.entries(clean).filter(([k]) => isPrivate(k)));
      const action: Action | undefined = Object.keys(later).length ? { type: 'profile', fields: later } : undefined;
      try {
        const saved = Object.keys(now).length ? await deps.updateProfile(now) : await deps.getProfile();
        const consented = await deps.hasConsent();
        return {
          content: JSON.stringify({
            profile: forModel(saved, consented),
            ...(action ? { waiting_for_tap: Object.keys(later), note: 'These private answers are NOT saved. The person sees a card to save them.' } : {}),
          }),
          action,
        };
      } catch {
        return { content: 'The profile rejected one of those values. Check the allowed values and try again.', isError: true };
      }
    }
    case 'screen': {
      if (!(await deps.hasConsent())) return { content: JSON.stringify({ error: 'consent_required' }) };
      const out = await deps.screen(await deps.getProfile(), input?.domain);
      if ('error' in out) return { content: JSON.stringify(out) };
      // The model gets the results plus what to ask next (best first) and
      // what only just missed, so its follow-up questions are the ones that
      // settle the most programs.
      return {
        content: JSON.stringify({
          results: out.results.slice(0, 25),
          ask_next: out.insights?.questions ?? [],
          near_misses: out.insights?.near_misses ?? [],
        }),
        results: out.results,
        insights: out.insights,
      };
    }
    case 'get_program':
      return { content: JSON.stringify(await deps.getProgram(String(input?.program_id ?? ''))) };
    case 'suggest_plan_add':
    case 'suggest_plan_status': {
      const id = String(input?.program_id ?? '').slice(0, 80);
      const program = id ? await deps.getProgram(id) as Record<string, unknown> | null : null;
      if (!program || (program as any).error) return { content: 'Unknown program_id. Use one from the screen results.', isError: true };
      return planAction(name, id, String((program as any).program_name ?? id), input);
    }
    case 'prepare_application': {
      if (!(await deps.hasConsent())) return { content: JSON.stringify({ error: 'consent_required' }) };
      const application = await deps.prepare(String(input?.program_id ?? ''));
      return { content: JSON.stringify({ prepared: true, note: 'The person now sees a review screen to approve.' }), application };
    }
    default:
      return { content: `Unknown tool ${name}`, isError: true };
  }
}


function planAction(tool: string, id: string, name: string, input: any): ToolOutcome {
  if (tool === 'suggest_plan_add') {
    return { content: JSON.stringify({ offered: true, note: 'The person sees an "Add to my plan" card. It is not added until they tap.' }), action: { type: 'plan_add', program_id: id, program_name: name } };
  }
  const status = String(input?.status ?? '');
  if (!(PLAN_STATUSES as readonly string[]).includes(status)) return { content: `status must be one of ${PLAN_STATUSES.join(', ')}`, isError: true };
  const follow = /^\d{4}-\d{2}-\d{2}$/.test(String(input?.follow_up_on ?? '')) ? String(input.follow_up_on) : undefined;
  const text = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? redactDeep(v.trim().slice(0, n)) : undefined);
  const action: Action = {
    type: 'plan_status', program_id: id, program_name: name, status,
    ...(follow ? { follow_up_on: follow } : {}),
    ...(text(input?.note, 200) ? { note: text(input?.note, 200) } : {}),
    ...(text(input?.contact, 200) ? { contact: text(input?.contact, 200) } : {}),
  };
  return { content: JSON.stringify({ offered: true, note: 'The person sees a card to save this to their plan. Nothing is saved until they tap.' }), action };
}
