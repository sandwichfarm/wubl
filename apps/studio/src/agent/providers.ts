/**
 * Model providers for the studio's own agent. Claude goes through the Anthropic SDK (claude.ts). OpenRouter,
 * ChatGPT (OpenAI), Gemini and Grok (xAI) all speak the OpenAI chat-completions API with function calling, so
 * they share one tool loop here; each differs only in its endpoint, its default model and (Gemini) the subset
 * of JSON Schema it accepts.
 */
import type { JsonSchema } from './tools.ts';
import { parseRetryAfter, type Failure } from './retry.ts';
import { fromChat } from './usage.ts';
import { knownModelInfo, parseModelInfo, type ModelInfo } from './capabilities.ts';

export type ProviderId = 'anthropic' | 'openrouter' | 'openai' | 'chatgpt-plan' | 'gemini' | 'xai' | 'groq' | 'mistral' | 'deepseek' | 'ollama' | 'custom';

export interface Provider {
  readonly id: ProviderId;
  readonly label: string;
  /** Where the user gets a key. */
  readonly keyUrl: string;
  readonly keyHint: string;
  readonly baseURL: string;
  /** A starting point; the model list comes from the provider once a key is in. */
  readonly defaultModel: string;
  /** Reduce tool schemas to what the provider accepts. */
  readonly schema?: (s: JsonSchema) => unknown;
  readonly headers?: Record<string, string>;
  /** Runs without a key (a local server). */
  readonly keyless?: boolean;
  /** Needs the user's own endpoint. */
  readonly needsEndpoint?: boolean;
  /**
   * Cap each reply at this many tokens. OpenRouter holds credits for every request in flight, sized by
   * `max_tokens` (or a large fixed cap when unset), so an uncapped tool loop fills that budget and gets a 402.
   */
  readonly maxTokens?: number;
  /** Signs in with ChatGPT (OAuth) instead of a key, and bills the ChatGPT plan (desktop app only). */
  readonly signIn?: boolean;
}

/** Gemini's function declarations take an OpenAPI subset: no additionalProperties, exclusive bounds or length limits. */
function geminiSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(geminiSchema);
  if (!s || typeof s !== 'object') return s;
  const keep = ['type', 'description', 'properties', 'required', 'items', 'enum', 'minimum', 'maximum', 'nullable', 'format'];
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (!keep.includes(k)) continue;
    if (k === 'properties') out[k] = Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, geminiSchema(pv)]));
    else out[k] = k === 'items' ? geminiSchema(v) : v;
  }
  if (Array.isArray(out.required) && !out.required.length) delete out.required;
  return out;
}

export const PROVIDERS: readonly Provider[] = [
  { id: 'anthropic', label: 'Claude', keyUrl: 'https://console.anthropic.com/settings/keys', keyHint: 'sk-ant-…', baseURL: 'https://api.anthropic.com', defaultModel: 'claude-opus-5-5' },
  { id: 'openrouter', label: 'OpenRouter', keyUrl: 'https://openrouter.ai/keys', keyHint: 'sk-or-…', baseURL: 'https://openrouter.ai/api/v1', defaultModel: 'openrouter/auto', headers: { 'X-Title': 'wubl' }, maxTokens: 8192 },
  { id: 'chatgpt-plan', label: 'ChatGPT plan', keyUrl: 'https://chatgpt.com/settings/usage', keyHint: 'sign in', baseURL: 'https://api.openai.com/v1', defaultModel: '', signIn: true },
  { id: 'openai', label: 'ChatGPT', keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-…', baseURL: 'https://api.openai.com/v1', defaultModel: 'gpt-5' },
  { id: 'gemini', label: 'Gemini', keyUrl: 'https://aistudio.google.com/apikey', keyHint: 'AIza…', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: 'gemini-2.5-pro', schema: geminiSchema },
  { id: 'xai', label: 'Grok', keyUrl: 'https://console.x.ai', keyHint: 'xai-…', baseURL: 'https://api.x.ai/v1', defaultModel: 'grok-4' },
  { id: 'groq', label: 'Groq', keyUrl: 'https://console.groq.com/keys', keyHint: 'gsk_…', baseURL: 'https://api.groq.com/openai/v1', defaultModel: 'openai/gpt-oss-120b' },
  { id: 'mistral', label: 'Mistral', keyUrl: 'https://console.mistral.ai/api-keys', keyHint: 'key', baseURL: 'https://api.mistral.ai/v1', defaultModel: 'mistral-large-latest' },
  { id: 'deepseek', label: 'DeepSeek', keyUrl: 'https://platform.deepseek.com/api_keys', keyHint: 'sk-…', baseURL: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat' },
  { id: 'ollama', label: 'Ollama (local)', keyUrl: 'https://ollama.com/download', keyHint: 'no key needed', baseURL: 'http://localhost:11434/v1', defaultModel: 'qwen3', keyless: true },
  { id: 'custom', label: 'Custom (OpenAI-compatible)', keyUrl: '', keyHint: 'if the server needs one', baseURL: '', defaultModel: '', keyless: true, needsEndpoint: true },
];

export const provider = (id: string): Provider => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0]!;

export class ProviderError extends Error {
  constructor(message: string, readonly status?: number, readonly detail: { limitSource?: string; reason?: string; retryAfter?: number; code?: string; param?: string } = {}) { super(message); }
}

function headers(p: Provider, key: string): Record<string, string> {
  return { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(p.headers ?? {}) };
}

async function failure(res: Response): Promise<ProviderError> {
  let msg = `${res.status} ${res.statusText}`;
  const detail: { limitSource?: string; reason?: string; retryAfter?: number } = {};
  const after = parseRetryAfter(res.headers.get('retry-after'));
  if (after !== undefined) detail.retryAfter = after;
  try {
    const j = (await res.json()) as unknown;
    const first = (Array.isArray(j) ? j[0] : j) as { error?: unknown; message?: unknown } | undefined;
    const e = first?.error;
    const m = typeof e === 'string' ? e : typeof (e as { message?: unknown })?.message === 'string' ? (e as { message: string }).message : typeof first?.message === 'string' ? first.message : '';
    // OpenRouter says which limit refused the request (in-flight budget, credits, key limit), and for a provider's
    // refusal ("Provider returned error") which provider it was and what it said.
    const meta = (e as { metadata?: Record<string, unknown> } | undefined)?.metadata;
    const raw = typeof meta?.raw === 'string' ? meta.raw : meta?.raw ? JSON.stringify(meta.raw) : '';
    const upstream = raw ? ((): string => { try { const r = JSON.parse(raw) as { error?: { message?: unknown } }; return typeof r.error?.message === 'string' ? r.error.message : raw; } catch { return raw; } })() : '';
    const who = typeof meta?.provider_name === 'string' ? `${meta.provider_name}: ` : '';
    if (m) msg = `${res.status}: ${m}${upstream ? ` (${who}${upstream.slice(0, 300)})` : ''}`;
    if (typeof meta?.limit_source === 'string') detail.limitSource = meta.limit_source;
    if (typeof meta?.reason === 'string') detail.reason = meta.reason;
  } catch { /* not JSON */ }
  return new ProviderError(msg, res.status, detail);
}

/** The provider's model ids (OpenAI-compatible `GET /models`), for the picker. */
export async function listModels(p: Provider, key: string, baseURL?: string, signal?: AbortSignal): Promise<string[]> {
  if (p.id === 'anthropic') {
    const res = await fetch(`${(baseURL || p.baseURL).replace(/\/+$/, '')}/v1/models?limit=100`, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, signal });
    if (!res.ok) throw await failure(res);
    return ((await res.json()) as { data: { id: string }[] }).data.map((m) => m.id);
  }
  const res = await fetch(`${(baseURL || p.baseURL).replace(/\/+$/, '')}/models`, { headers: headers(p, key), signal });
  if (!res.ok) throw await failure(res);
  const j = (await res.json()) as { data?: { id: string }[] };
  return (j.data ?? []).map((m) => m.id.replace(/^models\//, '')).sort();
}

/**
 * The provider's models with what it says about each. OpenRouter describes modalities and tool support, and its default
 * list holds only text-output models, so `output_modalities=all` asks for the music, voice and speech models too. Every
 * other provider gives ids only (capabilities then come from agent/capabilities.ts's other sources).
 */
export async function listModelInfo(p: Provider, key: string, baseURL?: string, signal?: AbortSignal): Promise<ModelInfo[]> {
  if (p.id === 'anthropic') return (await listModels(p, key, baseURL, signal)).map((id) => ({ id, input: [], output: [], tools: null }));
  const res = await fetch(`${(baseURL || p.baseURL).replace(/\/+$/, '')}/models${p.id === 'openrouter' ? '?output_modalities=all' : ''}`, { headers: headers(p, key), signal });
  if (!res.ok) throw await failure(res);
  const j = (await res.json()) as { data?: unknown[] };
  // Ids only (OpenAI, Gemini…): what is known by name fills in; otherwise the modalities stay unknown (empty).
  return (Array.isArray(j.data) ? j.data : []).map((v) => { const m = parseModelInfo(v); if (!m) return null; const k = m.input.length || m.output.length ? null : knownModelInfo(p.id, m.id.replace(/^models\//, '')); return k ?? { ...m, id: m.id.replace(/^models\//, '') }; }).filter((m): m is ModelInfo => m !== null).sort((a, b) => a.id.localeCompare(b.id));
}

/** A part of a user message: text, a picture or a sound (OpenAI-style content parts). */
export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'input_audio'; input_audio: { data: string; format: string } };

export interface ChatToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'user'; content: ChatPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ChatTool { readonly name: string; readonly description: string; readonly inputSchema: JsonSchema }

/** One chat-completions request. */
export async function chat(p: Provider, key: string, baseURL: string, model: string, messages: ChatMessage[], tools: readonly ChatTool[], signal: AbortSignal) {
  const res = await fetch(`${(baseURL || p.baseURL).replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: headers(p, key),
    signal,
    body: JSON.stringify({
      model, messages, tool_choice: 'auto',
      ...(p.maxTokens ? { max_tokens: p.maxTokens } : {}),
      tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: p.schema ? p.schema(t.inputSchema) : t.inputSchema } })),
    }),
  });
  if (!res.ok) throw await failure(res);
  const j = (await res.json()) as { choices?: { message: { content: string | null; tool_calls?: ChatToolCall[] }; finish_reason: string }[]; usage?: unknown; error?: { message?: string; code?: number } };
  const c = j.choices?.[0];
  // OpenRouter can answer 200 with an error body when the upstream provider fails mid-request.
  if (!c) throw new ProviderError(j.error?.message ? `${j.error.code ?? ''}: ${j.error.message}`.replace(/^: /, '') : 'the provider sent no reply', j.error?.code);
  return { ...c, usage: fromChat(j.usage) };
}

/** What the retry logic needs from any error the providers throw (fetch's network TypeError included). */
export function failureOf(e: unknown): Failure | null {
  if (e instanceof DOMException && e.name === 'AbortError') return null;
  if (e instanceof ProviderError) return { status: e.status, message: e.message, ...e.detail };
  if (e instanceof TypeError) return { message: e.message };
  return null;
}

