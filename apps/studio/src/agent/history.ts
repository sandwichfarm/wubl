/**
 * What the model has seen, in one neutral form that converts to either API: Claude's Messages API or the OpenAI
 * chat-completions API that every other provider speaks. A conversation keeps this, so it can be resumed in a
 * later session and carried on with any connection. Claude's own content blocks (thinking included) are kept
 * beside an assistant turn and sent back verbatim while the conversation stays on Claude.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { ChatMessage } from './providers.ts';

export interface Call { readonly id: string; readonly name: string; readonly input: unknown }
export interface Result { readonly id: string; readonly content: string; readonly error?: boolean }
export type Turn =
  | { readonly role: 'user'; readonly text: string }
  | { readonly role: 'assistant'; readonly text: string; readonly calls: readonly Call[]; readonly native?: readonly unknown[] }
  | { readonly role: 'tool'; readonly results: readonly Result[] };

/** Tool-call ids must match ^[a-zA-Z0-9_-]+$ on Claude; other providers' ids are passed through that filter. */
const safeId = (id: string): string => id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'call';

/** Claude Messages: consecutive turns of one role are merged, and tool results come first in a user message. */
export function toAnthropic(turns: readonly Turn[]): Anthropic.Beta.BetaMessageParam[] {
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  const add = (role: 'user' | 'assistant', blocks: Anthropic.Beta.BetaContentBlockParam[]) => {
    if (!blocks.length) return;
    const last = out.at(-1);
    if (last && last.role === role) last.content = [...(last.content as Anthropic.Beta.BetaContentBlockParam[]), ...blocks];
    else out.push({ role, content: blocks });
  };
  for (const t of turns) {
    if (t.role === 'user') add('user', [{ type: 'text', text: t.text }]);
    else if (t.role === 'tool') add('user', t.results.map((r) => ({ type: 'tool_result' as const, tool_use_id: safeId(r.id), content: r.content, ...(r.error ? { is_error: true } : {}) })));
    else if (t.native?.length) add('assistant', t.native as Anthropic.Beta.BetaContentBlockParam[]);
    else add('assistant', [
      ...(t.text.trim() ? [{ type: 'text' as const, text: t.text }] : []),
      ...t.calls.map((c) => ({ type: 'tool_use' as const, id: safeId(c.id), name: c.name, input: (c.input ?? {}) as Record<string, unknown> })),
    ]);
  }
  return out;
}

/** OpenAI chat completions: one `tool` message per result. */
export function toChat(turns: readonly Turn[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const t of turns) {
    if (t.role === 'user') out.push({ role: 'user', content: t.text });
    else if (t.role === 'tool') for (const r of t.results) out.push({ role: 'tool', tool_call_id: safeId(r.id), content: r.content });
    else out.push({
      role: 'assistant', content: t.text || null,
      ...(t.calls.length ? { tool_calls: t.calls.map((c) => ({ id: safeId(c.id), type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) } : {}),
    });
  }
  return out;
}

/**
 * Make a history safe to send again after a turn ended badly: drop an assistant turn whose tool calls never got
 * results, then a user message that never got an answer.
 */
export function settle(turns: Turn[]): void {
  const last = turns.at(-1);
  if (last?.role === 'assistant' && last.calls.length) turns.pop();
  if (turns.at(-1)?.role === 'user') turns.pop();
}

/** A rough token count (four characters a token), for the context hint under the message box. */
export const roughTokens = (turns: readonly Turn[]): number => Math.round(JSON.stringify(turns).length / 4);
