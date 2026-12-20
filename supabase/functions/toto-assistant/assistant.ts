// One chat turn: redact -> store -> Claude with tools (manual loop) -> store.
//
// A manual loop rather than the SDK tool runner because every tool call is
// executed here, as the session user, with consent checks — and because the
// model must never get a tool that approves or sends anything.
import type Anthropic from 'npm:@anthropic-ai/sdk@1.22.0';
import { redact } from './redact.ts';
import { SYSTEM_PROMPT } from './system_prompt.ts';
import { TOOLS, runTool, type Action, type ToolDeps } from './tools.ts';
import type { ScreenInsights, ScreenResult } from './screen.ts';

export interface ChatStore {
  history(limit: number): Promise<{ role: 'user' | 'assistant'; content: string }[]>;
  append(role: 'user' | 'assistant', content: string): Promise<void>;
}

export interface Logger {
  info(event: string, data?: Record<string, unknown>): void;
}

// The subset of the SDK client this file uses, so tests can pass a mock.
export interface ModelClient {
  beta: { messages: { create(params: any): Promise<Anthropic.Beta.BetaMessage> } };
}

export interface TurnDeps {
  client: ModelClient;
  chat: ChatStore;
  tools: ToolDeps;
  log: Logger;
  model?: string;
  effort?: string;
}

export interface TurnResult {
  reply: string;
  results?: ScreenResult[];
  insights?: ScreenInsights;
  application?: unknown;
  // Cards for the person to tap: private profile answers, add to plan, plan
  // status. The model only suggests; the app writes after the tap.
  actions?: Action[];
  // A tool refused for lack of consent: the page shows its consent card.
  needs_consent?: boolean;
}

const MAX_TOOL_ROUNDS = 8;
const MAX_MESSAGE_CHARS = 4000;

// Cheapest model, chosen by zack for testing (2026-12-18). Override with the
// ANTHROPIC_MODEL secret, e.g. claude-sonnet-5-5 or claude-opus-5-5.
export const DEFAULT_MODEL = 'claude-haiku-5-5';

export function supportsFallback(model: string): boolean {
  return !model.startsWith('claude-haiku');
}

// The chat shows text, never HTML, and some models (free OpenRouter ones in
// particular) write Markdown anyway. Strip the marks so nobody sees "**".
export function plainText(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[*]\s+/gm, '- ');
}

export async function chatTurn(rawMessage: unknown, deps: TurnDeps, opts: { today?: unknown } = {}): Promise<TurnResult> {
  // The person's own date (sent by the app), so "call back Monday" lands on the right day.
  const today = typeof opts.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.today) ? opts.today : new Date().toISOString().slice(0, 10);
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
    return { reply: 'Type a message to get started.' };
  }
  // Redact FIRST: nothing below — storage, logs, tools, the model — ever
  // sees the original text.
  const message = redact(rawMessage.slice(0, MAX_MESSAGE_CHARS));
  deps.log.info('turn', { chars: message.length, redacted: message !== rawMessage.slice(0, MAX_MESSAGE_CHARS) });

  const past = await deps.chat.history(30);
  await deps.chat.append('user', message);

  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...past.map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: message },
  ];

  let results: ScreenResult[] | undefined;
  let insights: ScreenInsights | undefined;
  let needsConsent = false;
  let application: unknown;
  const actions: Action[] = [];
  let reply = '';

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const model = deps.model ?? DEFAULT_MODEL;
    const response = await deps.client.beta.messages.create({
      model,
      max_tokens: 16000,
      system: `Today is ${weekday}, ${today}.\n${SYSTEM_PROMPT}`,
      tools: TOOLS,
      messages,
      output_config: { effort: deps.effort ?? 'low' },
      // On a policy decline, the API re-runs the request on a fallback model.
      // Haiku has no server-side fallback, so it gets the plain refusal reply.
      ...(supportsFallback(model)
        ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
        : {}),
    });

    if (response.stop_reason === 'refusal') {
      reply = "I can't help with that here. For help with a program, call them directly or contact Annum support.";
      break;
    }

    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    const toolUses = response.content.filter(
      (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use',
    );

    if (response.stop_reason !== 'tool_use' || !toolUses.length) {
      reply = text || reply;
      break;
    }

    messages.push({ role: 'assistant', content: response.content as Anthropic.Beta.BetaContentBlockParam[] });
    const toolResults: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const use of toolUses) {
      deps.log.info('tool', { name: use.name });
      let outcome;
      try {
        outcome = await runTool(use.name, use.input, deps.tools);
      } catch {
        outcome = { content: 'That did not work. Try again or offer the program phone number.', isError: true };
      }
      if (outcome.results) { results = outcome.results; insights = outcome.insights; }
      if (outcome.application) application = outcome.application;
      if ((outcome as { action?: Action }).action) addAction(actions, (outcome as { action: Action }).action);
      if (String(outcome.content).includes('consent_required')) needsConsent = true;
      toolResults.push({ type: 'tool_result', tool_use_id: use.id, content: outcome.content, is_error: outcome.isError });
    }
    messages.push({ role: 'user', content: toolResults });
    if (round === MAX_TOOL_ROUNDS) reply = text || 'Sorry, that took too many steps. Could you ask again more simply?';
  }

  if (!reply) reply = 'Sorry, I lost my train of thought. Could you say that again?';
  reply = plainText(reply);
  await deps.chat.append('assistant', reply);
  return { reply, results, insights, application, ...(actions.length ? { actions } : {}), ...(needsConsent ? { needs_consent: true } : {}) };
}

// One card per kind of change: private answers merge into one profile card,
// and a later suggestion for the same program replaces the earlier one.
function addAction(list: Action[], action: Action) {
  if (action.type === 'profile') {
    const existing = list.find((a) => a.type === 'profile') as Extract<Action, { type: 'profile' }> | undefined;
    if (existing) { existing.fields = { ...existing.fields, ...action.fields }; return; }
  } else {
    const at = list.findIndex((a) => a.type === action.type && 'program_id' in a && a.program_id === action.program_id);
    if (at !== -1) { list[at] = action; return; }
  }
  list.push(action);
}
