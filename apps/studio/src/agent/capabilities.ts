/**
 * What a connection's model can do: call tools, see pictures, hear audio, speak (a voice) or make music. The chat agent
 * needs tools; a sub-agent needs tools; a sound provider needs speaks or music.
 *
 * Sources, strongest first:
 * 1. what the person set on the connection (YES / NO), for providers that report nothing;
 * 2. what the provider reports: OpenRouter's `/models` gives each model's input and output modalities and its
 *    supported parameters (`tools`); DeepSeek gives input/output modalities; Mistral gives `capabilities` booleans
 *    (`audio_speech`, `function_calling`, `vision`). OpenAI's audio models are known by id (`knownModelInfo`).
 *    Anthropic, Gemini, xAI and Groq report no audio output (checked 2026-12-16);
 * 3. what this session learned: a model that refused pictures or audio (agent/media.ts);
 * 4. a few facts that hold for a whole provider (Claude takes no audio; the ChatGPT plan route is text and
 *    pictures only, with no audio in or out).
 * Anything else stays `unknown`, shown as unknown and never as yes.
 */
import type { Connection } from './connections.ts';
import { accepts } from './media.ts';
import type { ProviderId } from './providers.ts';

export const CAPS = ['tools', 'sees', 'hears', 'speaks', 'music'] as const;
export type Cap = (typeof CAPS)[number];
export type Tri = 'yes' | 'no' | 'unknown';
export type Caps = Readonly<Record<Cap, Tri>>;
export const CAP_LABEL: Record<Cap, string> = { tools: 'TOOLS', sees: 'SEES', hears: 'HEARS', speaks: 'SPEAKS', music: 'MUSIC' };

/** One model as a provider describes it. Only OpenRouter fills more than `id`. */
export interface ModelInfo {
  readonly id: string;
  readonly input: readonly string[];
  readonly output: readonly string[];
  /** Calls tools (`tools` in supported_parameters); null when the provider doesn't say. */
  readonly tools: boolean | null;
  /** Prices in USD as the provider lists them (per token, or per request). */
  readonly price?: { readonly request?: number; readonly prompt?: number; readonly completion?: number; readonly audio_output?: number };
  readonly description?: string;
}

/** What a model makes, when it makes sound. */
export type SoundKind = 'music' | 'voice' | 'speech';

/** OpenRouter's `/models` entry → ModelInfo. Untrusted JSON: anything odd reads as unknown. */
export function parseModelInfo(v: unknown): ModelInfo | null {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id) return null;
  // OpenRouter nests the modalities in `architecture`; DeepSeek puts them on the model; Mistral has `capabilities` booleans.
  const arch = (o.architecture && typeof o.architecture === 'object' ? o.architecture : o) as Record<string, unknown>;
  const mc = (o.capabilities && typeof o.capabilities === 'object' ? o.capabilities : null) as Record<string, unknown> | null;
  const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, 12) : []);
  const params = Array.isArray(o.supported_parameters) ? o.supported_parameters : null;
  const p = (o.pricing && typeof o.pricing === 'object' ? o.pricing : {}) as Record<string, unknown>;
  const num = (x: unknown) => { const n = typeof x === 'string' ? Number(x) : typeof x === 'number' ? x : NaN; return Number.isFinite(n) && n > 0 ? n : undefined; };
  const price = Object.fromEntries((['request', 'prompt', 'completion', 'audio_output'] as const).map((k) => [k, num(p[k])]).filter(([, x]) => x !== undefined));
  return {
    id: o.id.slice(0, 120),
    input: mc && !arch.input_modalities ? ['text', ...(mc.vision === true ? ['image'] : []), ...(mc.audio === true || mc.audio_transcription === true ? ['audio'] : [])] : strs(arch.input_modalities),
    output: mc && !arch.output_modalities ? (mc.audio_speech === true ? ['speech'] : ['text']) : strs(arch.output_modalities),
    tools: params ? params.includes('tools') : typeof mc?.function_calling === 'boolean' ? mc.function_calling : null,
    ...(Object.keys(price).length ? { price } : {}),
    ...(typeof o.description === 'string' ? { description: o.description.slice(0, 300) } : {}),
  };
}

/** A music model, judged by what the provider says about it. Lyria is the only family today. */
const isMusic = (info: ModelInfo): boolean => /lyria|music|song/i.test(`${info.id} ${info.description ?? ''}`);

/** What a model makes, from its reported outputs: `audio` out on chat completions is music or a voice; `speech` is text-to-speech. */
export function soundKindOf(info: ModelInfo | null | undefined): SoundKind | null {
  if (!info) return null;
  if (info.output.includes('audio')) return isMusic(info) ? 'music' : 'voice';
  if (info.output.includes('speech')) return 'speech';
  return null;
}

/**
 * OpenAI's model list carries ids only (checked 2026-12-16), but its audio models are known by name: gpt-audio and
 * gpt-4o(-mini)-audio answer chat completions with `modalities: ["text","audio"]` (a voice, with tools), and the TTS
 * models speak through `/audio/speech`.
 */
export function knownModelInfo(p: ProviderId, id: string): ModelInfo | null {
  if (p === 'openrouter' && /^openai\/gpt-(4o(-mini)?-)?audio/.test(id)) return { id, input: ['text', 'audio'], output: ['text', 'audio'], tools: true };
  if (p !== 'openai') return null;
  if (/^gpt-(4o(-mini)?-)?audio/.test(id)) return { id, input: ['text', 'audio'], output: ['text', 'audio'], tools: true };
  if (hearsOnResponses(id)) return { id, input: ['text', 'image', 'audio'], output: ['text'], tools: true };
  if (/^(tts-1|gpt-4o(-mini)?-tts)/.test(id)) return { id, input: ['text'], output: ['speech'], tools: false };
  return null;
}

/**
 * OpenAI models that take audio on the Responses API only (checked 2026-12-18: "Only GPT-6.3 Astra currently supports
 * audio understanding in the Responses API"). claude.ts sends their audio there.
 */
export const hearsOnResponses = (id: string): boolean => /^gpt-6\.3-astra(-\d{4}-\d{2}-\d{2})?$/.test(id);

/** The provider said something about this model besides its id. */
const described = (i: ModelInfo): boolean => i.input.length > 0 || i.output.length > 0 || i.tools !== null;

/** What the provider reports about one model. A list it left out says nothing: that is unknown, not no. */
export function capsFromInfo(info: ModelInfo): Partial<Record<Cap, Tri>> {
  const kind = soundKindOf(info);
  return {
    ...(info.tools !== null ? { tools: info.tools ? 'yes' : 'no' } : {}),
    ...(info.input.length ? { sees: info.input.includes('image') ? 'yes' : 'no', hears: info.input.includes('audio') ? 'yes' : 'no' } : {}),
    ...(info.output.length ? { speaks: kind === 'voice' || kind === 'speech' ? 'yes' : 'no', music: kind === 'music' ? 'yes' : 'no' } : {}),
  };
}

/** Facts that hold for a whole provider, whatever the model. */
export function knownCaps(p: ProviderId): Partial<Record<Cap, Tri>> {
  switch (p) {
    case 'anthropic': return { tools: 'yes', sees: 'yes', hears: 'no', speaks: 'no', music: 'no' };
    // Preview limitations: "Audio/video input … not supported"; only /v1/responses with function tools.
    case 'chatgpt-plan': return { tools: 'yes', sees: 'yes', hears: 'no', speaks: 'no', music: 'no' };
    // Ollama's OpenAI-compatible chat API answers in text.
    case 'ollama': return { speaks: 'no', music: 'no' };
    default: return {};
  }
}

// ------------------------------------------------------------ what the providers reported, kept between visits

const INFO_KEY = 'wubl.models.info';
const ls = typeof localStorage === 'undefined' ? null : localStorage;
const infos = new Map<string, ModelInfo>();
const infoKey = (p: ProviderId, baseURL: string, model: string): string => `${p}|${baseURL}|${model}`;
try { for (const [k, v] of Object.entries(JSON.parse(ls?.getItem(INFO_KEY) ?? '{}') as Record<string, unknown>)) { const i = parseModelInfo(v); if (i) infos.set(k, i); } } catch { /* unreadable: start empty */ }

/** Keep what a provider said about its models (the model list call), for capabilities and sound. */
export function rememberInfo(p: ProviderId, baseURL: string, list: readonly ModelInfo[]): void {
  for (const i of list) infos.set(infoKey(p, baseURL, i.id), i);
  // Only models someone could pick are worth keeping: a full OpenRouter list is ~800 entries.
  try { ls?.setItem(INFO_KEY, JSON.stringify(Object.fromEntries([...infos].map(([k, i]) => [k, { id: i.id, architecture: { input_modalities: i.input, output_modalities: i.output }, ...(i.tools !== null ? { supported_parameters: i.tools ? ['tools'] : [] } : {}), pricing: i.price ?? {}, description: i.description }])))); } catch { /* full */ }
}
export function infoOf(p: ProviderId, baseURL: string, model: string): ModelInfo | null {
  const kept = infos.get(infoKey(p, baseURL, model)) ?? null;
  // An entry that is only an id must not hide what is known by name.
  return kept && described(kept) ? kept : (baseURL ? null : knownModelInfo(p, model)) ?? kept;
}
export function forgetInfo(): void { infos.clear(); ls?.removeItem(INFO_KEY); }

export interface CapsView {
  readonly caps: Caps;
  /** Where each capability's value came from. */
  readonly from: Readonly<Record<Cap, 'set' | 'provider' | 'learned' | 'known' | 'unknown'>>;
  /** The provider described this model, not only listed its id. */
  readonly reported: boolean;
}

/** A connection's capabilities for one of its models (its own model when none is given). */
export function capsOf(c: Connection, model: string, info: ModelInfo | null = infoOf(c.provider, c.baseURL, model)): CapsView {
  const set = c.caps ?? {};
  const rep = info ? capsFromInfo(info) : {};
  const known = knownCaps(c.provider);
  const media = accepts(c.provider, c.baseURL, model, 'auto');
  const learned: Partial<Record<Cap, Tri>> = { ...(media.image ? {} : { sees: 'no' }), ...(media.audio ? {} : { hears: 'no' }) };
  const caps = {} as Record<Cap, Tri>;
  const from = {} as Record<Cap, CapsView['from'][Cap]>;
  for (const k of CAPS) {
    const v = set[k] ? ['set', set[k]] : rep[k] ? ['provider', rep[k]] : learned[k] ? ['learned', learned[k]] : known[k] ? ['known', known[k]] : ['unknown', 'unknown'];
    from[k] = v[0] as CapsView['from'][Cap];
    caps[k] = v[1] as Tri;
  }
  return { caps, from, reported: !!info && described(info) };
}

/** May this model run a tool loop (chat agent or sub-agent)? Unknown is allowed: a refusal says so. */
export const canAgent = (c: Caps): boolean => c.tools !== 'no';
/** May this model be a sound provider? Only when it is known to make sound. */
export const canSound = (c: Caps): boolean => c.speaks === 'yes' || c.music === 'yes';
