/**
 * Which media (spectrogram images, rendered audio) a model may be sent. Many models take text only, and a server
 * like Ollama refuses the whole request when it carries a picture or a sound ("model does not support multimodal
 * requests"), which used to end the agent's turn. So media is sent only where it is accepted; anything else goes as a
 * short text note in its place, as audio always has for Claude.
 *
 * Three sources, strongest first:
 * 1. the connection's own setting (MEDIA in the connection form), when the user picked one;
 * 2. what this session learned: a model that refused media is not sent it again until the page reloads;
 * 3. what is known about the provider (Claude reads images and cannot hear). Only facts the studio relies on are listed:
 *    a wrong "no" would never be corrected, a wrong "yes" costs one refused request.
 * Anything unknown is sent: a refusal is caught, the same request is sent once more with notes in place of the
 * media, and the refusal is remembered (see `refusedKinds`).
 */
import type { ProviderId } from './providers.ts';

export type MediaKind = 'image' | 'audio';
/** Whether each kind may be sent. */
export interface Accepts { readonly image: boolean; readonly audio: boolean }
/** A connection's MEDIA setting: `auto` (unset) decides per model; the others are the user's word. */
export type MediaSetting = 'auto' | 'none' | 'images' | 'all';
export const MEDIA_SETTINGS: readonly MediaSetting[] = ['auto', 'none', 'images', 'all'];
export const MEDIA_LABEL: Record<MediaSetting, string> = { auto: 'AUTO', none: 'TEXT', images: 'IMAGES', all: 'IMG+AUDIO' };

export const ALL: Accepts = { image: true, audio: true };

/** What is known per provider, without asking it. `undefined` for a kind means unknown: send it and see. */
function known(p: ProviderId): Partial<Accepts> {
  switch (p) {
    case 'anthropic': return { image: true, audio: false };
    default: return {};
  }
}

/** The session's memory of refusals, by provider, endpoint and model. Never saved: a reload tries again. */
const refused = new Map<string, Set<MediaKind>>();
const keyOf = (p: ProviderId, baseURL: string, model: string): string => `${p}|${baseURL}|${model}`;

export function rememberRefused(p: ProviderId, baseURL: string, model: string, kinds: Iterable<MediaKind>): void {
  const k = keyOf(p, baseURL, model);
  const s = refused.get(k) ?? new Set<MediaKind>();
  for (const x of kinds) s.add(x);
  refused.set(k, s);
}
export function forgetRefused(): void { refused.clear(); }

/** What may be sent to this model now. */
export function accepts(p: ProviderId, baseURL: string, model: string, setting: MediaSetting = 'auto'): Accepts {
  if (setting === 'none') return { image: false, audio: false };
  if (setting === 'images') return { image: true, audio: false };
  if (setting === 'all') return ALL;
  const k = known(p);
  const r = refused.get(keyOf(p, baseURL, model));
  return { image: k.image !== false && !r?.has('image'), audio: k.audio !== false && !r?.has('audio') };
}

/** The text sent in place of media the model does not take. Claude's audio note has always read this way. */
export const withheldNote = (kind: MediaKind, caption: string | undefined): string =>
  `(${caption ?? kind}: not sent, this model takes no ${kind === 'image' ? 'images' : 'audio'})`;

/**
 * Which of the kinds a request carried did the provider refuse, judging by its error? Null when the error is not a
 * media refusal, or names a kind the request did not carry (then sending it again without media would not help).
 * "multimodal" (Ollama), "image input" (OpenRouter's routing), "vision", "audio" are what servers say.
 */
export function refusedKinds(f: { status?: number; message: string }, carried: ReadonlySet<MediaKind>): Set<MediaKind> | null {
  if (!carried.size || f.status === undefined || f.status < 400 || f.status >= 500 || f.status === 401 || f.status === 403 || f.status === 429) return null;
  const m = f.message.toLowerCase();
  const out = new Set<MediaKind>();
  if (/multi-?modal|content part|\bmedia\b|attachment|must be a string/.test(m)) for (const k of carried) out.add(k);
  if (/\bimages?\b|vision|picture|image_url/.test(m) && carried.has('image')) out.add('image');
  if (/\baudio\b|input_audio/.test(m) && carried.has('audio')) out.add('audio');
  return out.size ? out : null;
}
