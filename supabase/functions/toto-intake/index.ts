// toto-intake — POST /toto-intake/{prepare|approve|deliver}
// Signed-in only. See intake.ts for the rules.
import { requireUser } from '../_shared/auth.ts';
import { HttpError, cors, errorResponse, json } from '../_shared/http.ts';
import { approve, deliver, prepare, type Deps } from './intake.ts';

export async function handler(req: Request, deps: () => Deps, auth = requireUser): Promise<Response> {
  const headers = cors(req.headers.get('Origin'));
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Only POST is supported.');
    const user = await auth(req);
    const step = new URL(req.url).pathname.split('/').filter(Boolean).pop();
    const body = await req.json().catch(() => ({}));
    if (step === 'prepare') return json(await prepare(deps(), user, body.program_id), 200, headers);
    if (step === 'approve') return json(await approve(deps(), user, body), 200, headers);
    if (step === 'deliver') return json(await deliver(deps(), user, body), 200, headers);
    throw new HttpError(404, 'Unknown step.');
  } catch (error) {
    return errorResponse(error, headers);
  }
}

if (import.meta.main) {
  const { liveDeps } = await import('./live.ts');
  Deno.serve((req) => handler(req, liveDeps));
}
