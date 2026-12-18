// OpenRouter adapter: lets Ask Toto run on OpenRouter's free models for
// testing (zack, 2026-12-18) without touching the chat loop.
//
// chatTurn speaks the Anthropic Messages shape. This client takes that same
// request, sends it to OpenRouter's OpenAI-compatible chat completions API,
// and turns the answer back into Anthropic-shaped content blocks, so redaction,
// the tool whitelist and the shared matcher behave exactly as on Claude.
//
// Free OpenRouter models may log or train on prompts: fine for the fake pilot
// households, not for real applicants. Redaction still runs before this.
import type { ModelClient } from './assistant.ts';

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
// OpenRouter's free router picks a free model that supports the request's
// features (tool calling included). Override with OPENROUTER_MODEL.
export const OPENROUTER_DEFAULT_MODEL = 'openrouter/free';

type Block = { type: string; [k: string]: any };
type AnthropicMessage = { role: 'user' | 'assistant'; content: string | Block[] };

export function toOpenAI(params: any): Record<string, unknown> {
  const messages: Record<string, unknown>[] = [];
  if (params.system) messages.push({ role: 'system', content: String(params.system) });
  for (const m of params.messages as AnthropicMessage[]) {
    if (typeof m.content === 'string') {
      messages.push({ role: m.role, content: m.content });
      continue;
    }
    if (m.role === 'assistant') {
      const text = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      const calls = m.content.filter((b) => b.type === 'tool_use').map((b) => ({
        id: b.id,
        type: 'function',
        function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
      }));
      messages.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    for (const b of m.content) {
      if (b.type === 'tool_result') {
        messages.push({ role: 'tool', tool_call_id: b.tool_use_id, content: String(b.content ?? '') });
      } else if (b.type === 'text') {
        messages.push({ role: 'user', content: b.text });
      }
    }
  }
  return {
    model: params.model,
    max_tokens: params.max_tokens,
    messages,
    tools: (params.tools ?? []).map((t: any) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.input_schema },
    })),
  };
}

export function fromOpenAI(body: any): { content: Block[]; stop_reason: string } {
  const choice = body?.choices?.[0];
  if (!choice) throw new Error(`OpenRouter returned no choice: ${body?.error?.message ?? 'unknown error'}`);
  const msg = choice.message ?? {};
  const content: Block[] = [];
  if (typeof msg.content === 'string' && msg.content.trim()) content.push({ type: 'text', text: msg.content });
  for (const call of msg.tool_calls ?? []) {
    let input: unknown = {};
    try {
      input = JSON.parse(call.function?.arguments || '{}');
    } catch {
      input = { _invalid_json: true };
    }
    content.push({ type: 'tool_use', id: call.id, name: call.function?.name, input });
  }
  const finish = choice.finish_reason;
  const stop_reason = finish === 'content_filter'
    ? 'refusal'
    : content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
  return { content, stop_reason };
}

export function openRouterClient(apiKey: string, fetchImpl: typeof fetch = fetch): ModelClient {
  return {
    beta: {
      messages: {
        async create(params: any) {
          const res = await fetchImpl(OPENROUTER_URL, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'X-Title': 'Ask Toto',
            },
            body: JSON.stringify(toOpenAI(params)),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${body?.error?.message ?? 'request failed'}`);
          return fromOpenAI(body) as any;
        },
      },
    },
  };
}
