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

export const TOOLS: Anthropic.Tool[] = [
  {
    name: 'get_profile',
    description: 'Read what the person has already told Annum (non-empty fields only). Call this before asking questions so you never re-ask a saved answer.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'update_profile',
    description: `Save answers the person gave. Only these fields: ${WRITABLE_PROFILE_FIELDS.join(', ')}. annual_income is yearly gross dollars (multiply monthly by 12). state is OR or MN. preferred_counties is a list of county names without "County". housing_status is one of renting, homeowner, buying, unhoused, staying-with-others, transitional, other. age_range is one of under-25, 25-54, 55-59, 60-61, 62-64, 65-plus.`,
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
}

const nonEmpty = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row ?? {}).filter(([k, v]) =>
    v != null && v !== '' && !(Array.isArray(v) && !v.length) && !['user_id', 'created_at', 'updated_at'].includes(k)));

// Saved form answers (addresses, landlord) only matter to forms, which the
// intake function fills itself: the model sees which ones are saved, never
// their values, so it doesn't re-ask them and they never enter a prompt.
function forModel(row: Record<string, unknown>) {
  const { form_answers, ...rest } = row ?? {};
  const out = nonEmpty(rest);
  const saved = form_answers && typeof form_answers === 'object' ? Object.keys(form_answers) : [];
  return saved.length ? { ...out, saved_form_answers: saved } : out;
}

export async function runTool(name: string, input: any, deps: ToolDeps): Promise<ToolOutcome> {
  switch (name) {
    case 'get_profile':
      return { content: JSON.stringify(forModel(await deps.getProfile())) };
    case 'update_profile': {
      const fields = input?.fields;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
        return { content: 'fields must be an object', isError: true };
      }
      const refused = Object.keys(fields).filter((k) => !(WRITABLE_PROFILE_FIELDS as readonly string[]).includes(k));
      if (refused.length) return { content: `Not allowed: ${refused.join(', ')}`, isError: true };
      try {
        return { content: JSON.stringify(forModel(await deps.updateProfile(redactDeep(fields)))) };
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
    case 'prepare_application': {
      if (!(await deps.hasConsent())) return { content: JSON.stringify({ error: 'consent_required' }) };
      const application = await deps.prepare(String(input?.program_id ?? ''));
      return { content: JSON.stringify({ prepared: true, note: 'The person now sees a review screen to approve.' }), application };
    }
    default:
      return { content: `Unknown tool ${name}`, isError: true };
  }
}
