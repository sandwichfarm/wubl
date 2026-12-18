/**
 * The OpenAI Responses API, as ChatGPT plan usage allows it (https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations):
 * `POST https://api.openai.com/v1/responses` with the plan's OAuth access token, `store: false` and `stream: true`
 * on every request, the whole history resent in `input` each time (no `previous_response_id`), the system prompt in
 * `instructions`, and wubl's tools as function tools grouped in one namespace. No hosted tools. A turn counts only
 * when `response.completed` arrives. An OpenAI API key uses it too, for a request that carries audio (claude.ts).
 */
import type { JsonSchema } from './tools.ts';
import { API, planFetch } from './chatgpt.ts';
import { ProviderError } from './providers.ts';
import { parseRetryAfter } from './retry.ts';
import { fromResponses, type Usage } from './usage.ts';
import type { Call } from './history.ts';

export const NAMESPACE = 'wubl';

/** Fields this route refuses. Never sent; `body` checks, so a later edit cannot slip one in. */
export const FORBIDDEN = [
  'background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata', 'moderation', 'multi_agent', 'prompt',
  'prompt_cache_retention', 'safety_identifier', 'temperature', 'top_logprobs', 'top_p', 'truncation', 'user', 'previous_response_id',
] as const;

/** Codes OpenAI documents for plan usage, with the HTTP status each comes with (a mid-stream failure has none of its own). */
export const PLAN_CODES: Record<string, number> = {
  subscription_sharing_user_not_eligible: 403,
  subscription_sharing_usage_limit_exceeded: 429,
  subscription_sharing_usage_unavailable: 503,
  subscription_sharing_unsupported_capability: 400,
  subscription_sharing_route_not_supported: 403,
  subscription_sharing_invalid_user: 401,
  chatpass_v2_scope_not_authorized: 403,
  chatpass_v2_invalid_authorization_context: 403,
  subscription_sharing_user_unavailable: 503,
};

export type InputItem =
  | { type: 'message'; role: 'user'; content: ({ type: 'input_text'; text: string } | { type: 'input_image'; image_url: string } | { type: 'input_audio'; audio_url: string })[] }
  | { type: 'message'; role: 'assistant'; content: { type: 'output_text'; text: string }[] }
  | { type: 'function_call'; call_id: string; name: string; namespace: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

export interface RespTool { readonly name: string; readonly description: string; readonly inputSchema: JsonSchema }

/** The request body: only these fields. */
export function body(model: string, instructions: string, input: readonly InputItem[], tools: readonly RespTool[]): Record<string, unknown> {
  const b: Record<string, unknown> = {
    model,
    instructions,
    input,
    tools: [{
      type: 'namespace', name: NAMESPACE, description: 'wubl studio: read and change the session, clips, devices, mix and arrangement.',
      // strict: false keeps optional arguments optional (strict mode would make every property required).
      tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.inputSchema, strict: false })),
    }],
    store: false,
    stream: true,
  };
  for (const k of FORBIDDEN) if (k in b) throw new Error(`${k} is not allowed on ChatGPT plan requests`);
  return b;
}

/** Server-sent events: one parsed `data:` payload per event. */
export async function* events(stream: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<Record<string, unknown>> {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + (buf[i] === '\r' ? 4 : 2));
        const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
        if (!data || data === '[DONE]') continue;
        try { yield JSON.parse(data) as Record<string, unknown>; } catch { /* not JSON: skip */ }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export interface RespReply { text: string; calls: Call[]; stop: 'end' | 'tools' | 'refusal' | 'length'; usage: Usage | null; model: string }

/** An error object from a body or an event: the documented code, kept exactly, with its HTTP status. */
function planError(e: { code?: unknown; message?: unknown; param?: unknown } | undefined, status: number | undefined, fallback: string, retryAfter?: number): ProviderError {
  const code = typeof e?.code === 'string' ? e.code : undefined;
  const param = typeof e?.param === 'string' ? e.param : undefined;
  const msg = typeof e?.message === 'string' && e.message ? e.message : fallback;
  return new ProviderError(`${code ? `${code}: ` : ''}${msg}`, status ?? (code ? PLAN_CODES[code] : undefined), {
    ...(code ? { code } : {}), ...(param ? { param } : {}), ...(retryAfter !== undefined ? { retryAfter } : {}),
  });
}

/** A failed response before the stream opened: a standard `error` object, or a bare `{"detail": "…"}` from direct admission. */
async function failure(res: Response): Promise<ProviderError> {
  const after = parseRetryAfter(res.headers.get('retry-after'));
  let j: { error?: { code?: unknown; message?: unknown; param?: unknown }; detail?: unknown } = {};
  try { j = await res.json(); } catch { /* not JSON */ }
  if (j.error && typeof j.error === 'object') return planError(j.error, res.status, `${res.status} ${res.statusText}`, after);
  const detail = typeof j.detail === 'string' ? j.detail : typeof j.detail === 'object' && j.detail ? JSON.stringify(j.detail) : '';
  return new ProviderError(`${res.status}: ${detail || res.statusText || 'request refused'}`, res.status, after !== undefined ? { retryAfter: after } : {});
}

/** One streamed request, read to its terminal event. */
export async function respond(token: string, b: Record<string, unknown>, signal: AbortSignal, f: typeof fetch = planFetch): Promise<RespReply> {
  const res = await f(`${API}/responses`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(b),
    signal,
  });
  if (!res.ok) throw await failure(res);
  if (!res.body) throw new ProviderError('network: the reply had no body');
  const texts = new Map<string, string>();
  const order: string[] = [];
  const calls: Call[] = [];
  let refused = false;
  let deltas = '';
  for await (const ev of events(res.body, signal)) {
    const type = ev.type;
    if (type === 'response.output_text.delta' && typeof ev.delta === 'string') deltas += ev.delta;
    else if (type === 'response.output_item.done') {
      const item = ev.item as { type?: string; id?: string; call_id?: string; name?: string; arguments?: string; content?: { type?: string; text?: string }[] } | undefined;
      if (item?.type === 'function_call' && item.name) {
        let input: unknown;
        try { input = JSON.parse(item.arguments || '{}'); } catch { input = undefined; }
        calls.push({ id: item.call_id || item.id || `call_${calls.length}`, name: item.name, input });
      } else if (item?.type === 'message') {
        const key = item.id ?? String(order.length);
        if (!texts.has(key)) order.push(key);
        texts.set(key, (item.content ?? []).filter((c) => c.type === 'output_text').map((c) => c.text ?? '').join(''));
        if ((item.content ?? []).some((c) => c.type === 'refusal')) refused = true;
      }
    } else if (type === 'response.completed' || type === 'response.incomplete') {
      const r = (ev.response ?? {}) as { usage?: unknown; model?: string; incomplete_details?: { reason?: string } };
      const text = order.length ? order.map((k) => texts.get(k)).join('\n\n') : deltas;
      const reason = r.incomplete_details?.reason;
      const stop = refused || reason === 'content_filter' ? 'refusal' : type === 'response.incomplete' ? 'length' : calls.length ? 'tools' : 'end';
      // A reply that stopped early may hold a half-written call that will never get a result.
      return { text, calls: stop === 'tools' ? calls : [], stop, usage: fromResponses(r.usage), model: r.model ?? (b.model as string) };
    } else if (type === 'response.failed') {
      const r = (ev.response ?? {}) as { error?: { code?: unknown; message?: unknown; param?: unknown } };
      throw planError(r.error, undefined, 'the response failed');
    } else if (type === 'error') {
      const e = (ev.error && typeof ev.error === 'object' ? ev.error : ev) as { code?: unknown; message?: unknown; param?: unknown };
      throw planError(e, undefined, 'the stream reported an error');
    }
  }
  // Read to the end without a terminal event: the stream was cut. Resending the whole request is safe (nothing is stored).
  throw new ProviderError('network: the stream ended before the reply completed');
}
