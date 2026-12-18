// requireUser — the only way a signed-in function learns who is calling.
//
// The user comes from the verified session token, never from a request
// parameter: Supabase Auth checks the token and returns its user. A missing,
// expired or anon/publishable token is a 401. Every function that touches a
// person's records calls this first and then filters by the returned id.
import { HttpError } from './http.ts';

export interface SessionUser {
  userId: string;
  email: string | null;
  token: string;
}

export type AuthFetch = (url: string, init: RequestInit) => Promise<Response>;

export async function requireUser(
  req: Request,
  { supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '', authFetch = fetch as AuthFetch } = {},
): Promise<SessionUser> {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  // Publishable keys are not sessions; JWTs are three dot-separated parts.
  if (!token || token.startsWith('sb_') || token.split('.').length !== 3) {
    throw new HttpError(401, 'Sign in to use this.');
  }
  const res = await authFetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    },
  });
  if (!res.ok) throw new HttpError(401, 'Your session has expired. Sign in again.');
  const user = await res.json();
  if (!user?.id || user.role === 'anon') throw new HttpError(401, 'Sign in to use this.');
  return { userId: user.id, email: user.email ?? null, token };
}
