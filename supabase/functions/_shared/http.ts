// Shared HTTP helpers for Toto's signed-in edge functions.

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Signed-in features are called from the site's own pages only.
const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ??
  'https://rangerzack.github.io,http://localhost:8777,http://127.0.0.1:8777')
  .split(',').map((o) => o.trim()).filter(Boolean);

export function cors(origin: string | null): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin && ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

export function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

export function errorResponse(error: unknown, headers: Record<string, string>): Response {
  if (error instanceof HttpError) return json({ error: error.message }, error.status, headers);
  // Never echo internals (or anything a person typed) back in a 500.
  console.error('unhandled', (error as Error)?.name ?? 'error');
  return json({ error: 'Something went wrong. Please try again.' }, 500, headers);
}

/** Canonical JSON: object keys sorted at every depth, so equal data hashes equally. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
