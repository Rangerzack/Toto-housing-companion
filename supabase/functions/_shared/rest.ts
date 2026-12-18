// Minimal service-role PostgREST and Storage client (no supabase-js, like the
// site). Service role bypasses RLS, so every caller filters by the session
// user explicitly; never pass a user id taken from a request body.
export interface Rest {
  select<T>(table: string, query: string): Promise<T[]>;
  insert<T>(table: string, row: unknown, opts?: { onConflict?: string; ignoreDuplicates?: boolean }): Promise<T[]>;
  update(table: string, query: string, patch: unknown): Promise<void>;
  storagePut(bucket: string, path: string, body: Uint8Array, contentType: string): Promise<void>;
  storageGet(bucket: string, path: string): Promise<Uint8Array>;
  storageSign(bucket: string, path: string, seconds: number): Promise<string>;
}

export function serviceRest(
  url = Deno.env.get('SUPABASE_URL') ?? '',
  key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
): Rest {
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const check = async (res: Response, what: string) => {
    if (!res.ok) throw new Error(`${what} failed: ${res.status}`);
    return res;
  };
  return {
    async select<T>(table: string, query: string) {
      const res = await check(await fetch(`${url}/rest/v1/${table}?${query}`, { headers }), `select ${table}`);
      return (await res.json()) as T[];
    },
    async insert<T>(table: string, row: unknown, opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
      const q = opts.onConflict ? `?on_conflict=${opts.onConflict}` : '';
      const prefer = ['return=representation'];
      if (opts.onConflict) prefer.push(opts.ignoreDuplicates ? 'resolution=ignore-duplicates' : 'resolution=merge-duplicates');
      const res = await check(await fetch(`${url}/rest/v1/${table}${q}`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Prefer: prefer.join(',') },
        body: JSON.stringify(row),
      }), `insert ${table}`);
      return (await res.json()) as T[];
    },
    async update(table: string, query: string, patch: unknown) {
      await check(await fetch(`${url}/rest/v1/${table}?${query}`, {
        method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(patch),
      }), `update ${table}`);
    },
    async storagePut(bucket: string, path: string, body: Uint8Array, contentType: string) {
      await check(await fetch(`${url}/storage/v1/object/${bucket}/${path}`, {
        method: 'POST', headers: { ...headers, 'Content-Type': contentType, 'x-upsert': 'true' }, body: new Blob([body as BlobPart]),
      }), 'storage put');
    },
    async storageGet(bucket: string, path: string) {
      const res = await check(await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { headers }), 'storage get');
      return new Uint8Array(await res.arrayBuffer());
    },
    async storageSign(bucket: string, path: string, seconds: number) {
      const res = await check(await fetch(`${url}/storage/v1/object/sign/${bucket}/${path}`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: seconds }),
      }), 'storage sign');
      const { signedURL } = await res.json();
      return `${url}/storage/v1${signedURL}`;
    },
  };
}

export const eq = (v: string) => `eq.${encodeURIComponent(v)}`;
