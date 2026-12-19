import { assert, assertEquals } from 'jsr:@std/assert@1';
import { chatTurn } from './assistant.ts';
import { fromOpenAI, openRouterClient, toOpenAI } from './openrouter.ts';
import { modelConfig } from './index.ts';
import { TOOLS } from './tools.ts';

Deno.test('Anthropic-shaped history becomes OpenAI messages, tool calls included', () => {
  const out: any = toOpenAI({
    model: 'openrouter/free', max_tokens: 100, system: 'sys', tools: TOOLS,
    messages: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: [{ type: 'text', text: 'checking' }, { type: 'tool_use', id: 't1', name: 'get_profile', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"state":"MN"}' }] },
    ],
  });
  assertEquals(out.messages[0], { role: 'system', content: 'sys' });
  assertEquals(out.messages[2].tool_calls[0].function, { name: 'get_profile', arguments: '{}' });
  assertEquals(out.messages[3], { role: 'tool', tool_call_id: 't1', content: '{"state":"MN"}' });
  assertEquals(out.tools.length, TOOLS.length);
  assertEquals(out.tools[0].function.name, TOOLS[0].name);
  assert(!('fallbacks' in out) && !('betas' in out));
});

Deno.test('OpenAI answers come back as Anthropic blocks', () => {
  const r = fromOpenAI({ choices: [{ finish_reason: 'tool_calls', message: { content: '', tool_calls: [
    { id: 'c1', type: 'function', function: { name: 'screen', arguments: '{"domain":"energy"}' } }] } }] });
  assertEquals(r.stop_reason, 'tool_use');
  assertEquals(r.content, [{ type: 'tool_use', id: 'c1', name: 'screen', input: { domain: 'energy' } }]);
  assertEquals(fromOpenAI({ choices: [{ finish_reason: 'content_filter', message: { content: null } }] }).stop_reason, 'refusal');
  assertEquals(fromOpenAI({ choices: [{ finish_reason: 'stop', message: { content: 'Hello' } }] }).stop_reason, 'end_turn');
});

Deno.test('a full turn on OpenRouter runs a tool, redacts first, and replies', async () => {
  const sent: any[] = [];
  const answers = [
    { choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [
      { id: 'c1', type: 'function', function: { name: 'get_profile', arguments: '{}' } }] } }] },
    { choices: [{ finish_reason: 'stop', message: { content: 'You live in Stearns County.' } }] },
  ];
  const fakeFetch = ((_u: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return Promise.resolve(new Response(JSON.stringify(answers.shift())));
  }) as unknown as typeof fetch;
  const stored: string[] = [];
  const result = await chatTurn('where do I live? ssn 123-45-6789', {
    client: openRouterClient('k', fakeFetch),
    model: 'openrouter/free',
    chat: { history: () => Promise.resolve([]), append: (_r, c) => { stored.push(c); return Promise.resolve(); } },
    log: { info: () => {} },
    tools: {
      getProfile: () => Promise.resolve({ state: 'MN', preferred_counties: ['Stearns'] }),
      updateProfile: () => Promise.resolve({}), hasConsent: () => Promise.resolve(true),
      screen: () => Promise.resolve({ results: [] }), getProgram: () => Promise.resolve({}),
      prepare: () => Promise.resolve({}),
    },
  });
  assertEquals(result.reply, 'You live in Stearns County.');
  assert(!JSON.stringify(sent).includes('6789'));
  assertEquals(sent[1].messages.at(-1).role, 'tool');
});

Deno.test('AI_PROVIDER switches provider; Anthropic stays the default', () => {
  const env = (m: Record<string, string>) => (k: string) => m[k];
  assertEquals(modelConfig(env({})).model, 'claude-haiku-5-5');
  assertEquals(modelConfig(env({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'k' })).model, 'openrouter/free');
  assertEquals(modelConfig(env({ AI_PROVIDER: 'OpenRouter', OPENROUTER_MODEL: 'x/y:free' })).model, 'x/y:free');
});
