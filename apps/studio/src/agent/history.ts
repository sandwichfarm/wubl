/**
 * What the model has seen, in one neutral form that converts to either API: Claude's Messages API or the OpenAI
 * chat-completions API that every other provider speaks. A conversation keeps this, so it can be resumed in a
 * later session and carried on with any connection. Claude's own content blocks (thinking included) are kept
 * beside an assistant turn and sent back verbatim while the conversation stays on Claude.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { ChatMessage } from './providers.ts';
import type { InputItem } from './responses.ts';
import type { Media } from './args.ts';
import { ALL, withheldNote, type Accepts } from './media.ts';

export interface Call { readonly id: string; readonly name: string; readonly input: unknown }
/** `media` (a spectrogram, a render) goes to the model once, with the turn that made it, and is never saved. */
export interface Result { readonly id: string; readonly content: string; readonly error?: boolean; readonly media?: readonly Media[] }
export type Turn =
  | { readonly role: 'user'; readonly text: string }
  | { readonly role: 'assistant'; readonly text: string; readonly calls: readonly Call[]; readonly native?: readonly unknown[] }
  | { readonly role: 'tool'; readonly results: readonly Result[] };

/** Tool-call ids must match ^[a-zA-Z0-9_-]+$ on Claude; other providers' ids are passed through that filter. */
const safeId = (id: string): string => id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'call';

/** Claude Messages: consecutive turns of one role are merged, and tool results come first in a user message. */
export function toAnthropic(turns: readonly Turn[], ok: Accepts = { image: true, audio: false }): Anthropic.Beta.BetaMessageParam[] {
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  const add = (role: 'user' | 'assistant', blocks: Anthropic.Beta.BetaContentBlockParam[]) => {
    if (!blocks.length) return;
    const last = out.at(-1);
    if (last && last.role === role) last.content = [...(last.content as Anthropic.Beta.BetaContentBlockParam[]), ...blocks];
    else out.push({ role, content: blocks });
  };
  const last = lastToolTurn(turns);
  for (const t of turns) {
    if (t.role === 'user') add('user', [{ type: 'text', text: t.text }]);
    else if (t.role === 'tool') add('user', t.results.map((r) => ({ type: 'tool_result' as const, tool_use_id: safeId(r.id), content: t === last && r.media?.length ? claudeContent(r, ok) : r.content, ...(r.error ? { is_error: true } : {}) })));
    else if (t.native?.length) add('assistant', t.native as Anthropic.Beta.BetaContentBlockParam[]);
    else add('assistant', [
      ...(t.text.trim() ? [{ type: 'text' as const, text: t.text }] : []),
      ...t.calls.map((c) => ({ type: 'tool_use' as const, id: safeId(c.id), name: c.name, input: (c.input ?? {}) as Record<string, unknown> })),
    ]);
  }
  return out;
}

/** The latest tool turn, while it is the end of the history: only its media is sent (once, when it is new). */
function lastToolTurn(turns: readonly Turn[]): Turn | undefined {
  const t = turns.at(-1);
  return t?.role === 'tool' ? t : undefined;
}

/** Claude reads images in a tool result; it cannot hear, so audio is named, not sent (and so are images it may not take). */
function claudeContent(r: Result, ok: Accepts): Anthropic.Beta.BetaToolResultBlockParam['content'] {
  return [
    { type: 'text', text: r.content },
    ...(r.media ?? []).flatMap((m) => (m.type === 'image' && ok.image
      ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: m.mime as 'image/png', data: m.data } }, ...(m.caption ? [{ type: 'text' as const, text: m.caption }] : [])]
      : [{ type: 'text' as const, text: withheldNote(m.type, m.caption) }])),
  ];
}

/**
 * OpenAI chat completions: one `tool` message per result. Media rides in a user message after them (tool messages
 * are text). Media the model does not take (`ok`) is named in that message instead, so the model knows it exists.
 */
export function toChat(turns: readonly Turn[], ok: Accepts = ALL): ChatMessage[] {
  const out: ChatMessage[] = [];
  const last = lastToolTurn(turns);
  for (const t of turns) {
    if (t.role === 'user') out.push({ role: 'user', content: t.text });
    else if (t.role === 'tool') {
      for (const r of t.results) out.push({ role: 'tool', tool_call_id: safeId(r.id), content: r.content });
      const media = t === last ? t.results.flatMap((r) => r.media ?? []) : [];
      const sent = media.filter((m) => ok[m.type]);
      const held = media.filter((m) => !ok[m.type]).map((m) => withheldNote(m.type, m.caption));
      if (sent.length) out.push({
        role: 'user',
        content: [
          { type: 'text', text: [`Attached by the tools above: ${sent.map((m) => m.caption ?? m.type).join('; ')}`, ...held].join('\n') },
          ...sent.map((m) => (m.type === 'image'
            ? { type: 'image_url' as const, image_url: { url: `data:${m.mime};base64,${m.data}` } }
            : { type: 'input_audio' as const, input_audio: { data: m.data, format: m.mime === 'audio/mpeg' ? 'mp3' : 'wav' } })),
        ],
      });
      else if (held.length) out.push({ role: 'user', content: `The tools above made media that was not attached:\n${held.join('\n')}` });
    }
    else out.push({
      role: 'assistant', content: t.text || null,
      ...(t.calls.length ? { tool_calls: t.calls.map((c) => ({ id: safeId(c.id), type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) } : {}),
    });
  }
  return out;
}

/**
 * OpenAI Responses (ChatGPT plan, and audio on an API key): the whole history as input items, every time (nothing is stored server side).
 * Calls carry wubl's tool namespace. Media rides in a user message after the outputs. Audio goes only
 * where `ok` says so: the plan takes none.
 */
export function toResponses(turns: readonly Turn[], ok: Accepts = { image: true, audio: false }, namespace = 'wubl'): InputItem[] {
  const out: InputItem[] = [];
  const last = lastToolTurn(turns);
  for (const t of turns) {
    if (t.role === 'user') out.push({ type: 'message', role: 'user', content: [{ type: 'input_text', text: t.text }] });
    else if (t.role === 'tool') {
      for (const r of t.results) out.push({ type: 'function_call_output', call_id: safeId(r.id), output: r.content });
      const media = t === last ? t.results.flatMap((r) => r.media ?? []) : [];
      if (media.length) out.push({
        type: 'message', role: 'user',
        content: [
          { type: 'input_text', text: `Attached by the tools above: ${media.map((m) => m.caption ?? m.type).join('; ')}` },
          ...media.map((m) => (ok[m.type]
            ? m.type === 'image'
              ? { type: 'input_image' as const, image_url: `data:${m.mime};base64,${m.data}` }
              : { type: 'input_audio' as const, audio_url: `data:${m.mime};base64,${m.data}` }
            : m.type === 'image' ? { type: 'input_text' as const, text: withheldNote('image', m.caption) } : { type: 'input_text' as const, text: `(${m.caption ?? 'audio'}: not sent, this route takes no audio)` })),
        ],
      });
    } else {
      if (t.text.trim()) out.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: t.text }] });
      for (const c of t.calls) out.push({ type: 'function_call', call_id: safeId(c.id), name: c.name, namespace, arguments: JSON.stringify(c.input ?? {}) });
    }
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

/** Attachment bytes are sent for one request and stay out of saved turns. */
export function withoutToolMedia(turn: Turn): Turn {
  if (turn.role !== 'tool' || !turn.results.some(r => r.media?.length)) return turn;
  return { ...turn, results: turn.results.map(({ media: _media, ...r }) => r) };
}

/** A rough text token count for the context hint. A provider meters audio and images separately. */
export const roughTokens = (turns: readonly Turn[]): number => Math.round(JSON.stringify(turns.map(withoutToolMedia)).length / 4);

/** The kinds of media the next request would carry (the newest tool turn's), before any is withheld. */
export function pendingMedia(turns: readonly Turn[]): Set<'image' | 'audio'> {
  const t = lastToolTurn(turns);
  return new Set(t?.role === 'tool' ? t.results.flatMap((r) => (r.media ?? []).map((m) => m.type)) : []);
}
