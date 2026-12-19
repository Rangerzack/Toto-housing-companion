import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { requireUser } from './auth.ts';
import { HttpError } from './http.ts';

const JWT = 'aaa.bbb.ccc';
const ok = (body: unknown) => () => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
const req = (auth?: string) =>
  new Request('https://fn.test', { headers: auth ? { Authorization: auth } : {} });

Deno.test('rejects a request with no token', async () => {
  await assertRejects(() => requireUser(req(), { authFetch: ok({ id: 'u' }) }), HttpError);
});

Deno.test('rejects the publishable key', async () => {
  await assertRejects(() => requireUser(req('Bearer sb_publishable_x'), { authFetch: ok({ id: 'u' }) }), HttpError);
});

Deno.test('rejects an expired token', async () => {
  const expired = () => Promise.resolve(new Response('{}', { status: 401 }));
  await assertRejects(() => requireUser(req(`Bearer ${JWT}`), { authFetch: expired }), HttpError);
});

Deno.test('returns the user Supabase Auth verified', async () => {
  const user = await requireUser(req(`Bearer ${JWT}`), { authFetch: ok({ id: 'user-a', email: 'a@x.test' }) });
  assertEquals(user.userId, 'user-a');
  assertEquals(user.email, 'a@x.test');
});
