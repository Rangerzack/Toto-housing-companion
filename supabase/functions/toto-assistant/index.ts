// toto-assistant — POST {message}. Signed-in only.
import Anthropic from 'npm:@anthropic-ai/sdk@1.22.0';
import { requireUser, type SessionUser } from '../_shared/auth.ts';
import { HttpError, cors, errorResponse, json } from '../_shared/http.ts';
import { eq, serviceRest } from '../_shared/rest.ts';
import { chatTurn, DEFAULT_MODEL, type TurnDeps } from './assistant.ts';
import { screen } from './screen.ts';
import { WRITABLE_PROFILE_FIELDS } from './tools.ts';
import { prepare } from '../toto-intake/intake.ts';
import { OPENROUTER_DEFAULT_MODEL, openRouterClient } from './openrouter.ts';
import { liveDeps as liveIntakeDeps } from '../toto-intake/live.ts';

// AI_PROVIDER picks who answers: 'anthropic' (default) or 'openrouter' for
// free-tier testing. Everything else (redaction, tools, matcher) is shared.
export function modelConfig(env: (k: string) => string | undefined = (k) => Deno.env.get(k)):
  Pick<TurnDeps, 'client' | 'model'> {
  if ((env('AI_PROVIDER') ?? '').toLowerCase() === 'openrouter') {
    return {
      client: openRouterClient(env('OPENROUTER_API_KEY') ?? ''),
      model: env('OPENROUTER_MODEL') || OPENROUTER_DEFAULT_MODEL,
    };
  }
  return {
    client: new Anthropic({ apiKey: env('ANTHROPIC_API_KEY') }) as unknown as TurnDeps['client'],
    model: env('ANTHROPIC_MODEL') || DEFAULT_MODEL,
  };
}

export function liveTurnDeps(user: SessionUser): TurnDeps {
  const rest = serviceRest();
  const uid = eq(user.userId);
  const getProfile = async () =>
    (await rest.select<Record<string, unknown>>('profiles', `user_id=${uid}&limit=1`))[0] ?? {};
  const intake = liveIntakeDeps();
  return {
    ...modelConfig(),
    effort: Deno.env.get('ANTHROPIC_EFFORT') ?? 'low',
    // Log events and counts only: never message text.
    log: { info: (event, data) => console.log(JSON.stringify({ event, ...data })) },
    chat: {
      async history(limit) {
        const rows = await rest.select<{ role: 'user' | 'assistant'; content: string }>('assistant_messages',
          `user_id=${uid}&select=role,content&order=created_at.desc&limit=${limit}`);
        return rows.reverse();
      },
      async append(role, content) {
        await rest.insert('assistant_messages', { user_id: user.userId, role, content });
      },
    },
    tools: {
      getProfile,
      async updateProfile(fields) {
        const patch = Object.fromEntries(Object.entries(fields).filter(([k]) =>
          (WRITABLE_PROFILE_FIELDS as readonly string[]).includes(k)));
        await rest.update('profiles', `user_id=${uid}`, patch);
        return await getProfile();
      },
      async hasConsent() {
        const rows = await rest.select<{ screening_and_forms: boolean }>('profile_consent', `user_id=${uid}`);
        return rows[0]?.screening_and_forms === true;
      },
      screen: (profile, domain) => screen(profile, domain),
      async getProgram(id) {
        const program = await intake.store.getProgram(id);
        if (!program) return { error: 'not_found' };
        const delivery = await intake.store.getDelivery(id);
        return { ...program, route: delivery?.route ?? 'packet' };
      },
      prepare: (id) => prepare(intake, user, id),
    },
  };
}

export async function handler(
  req: Request,
  makeDeps: (user: SessionUser) => TurnDeps = liveTurnDeps,
  auth = requireUser,
): Promise<Response> {
  const headers = cors(req.headers.get('Origin'));
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Only POST is supported.');
    const user = await auth(req);
    const body = await req.json().catch(() => ({}));
    return json(await chatTurn(body.message, makeDeps(user), { today: body.local_date }), 200, headers);
  } catch (error) {
    return errorResponse(error, headers);
  }
}

if (import.meta.main) Deno.serve((req) => handler(req));
