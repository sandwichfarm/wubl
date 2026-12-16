/**
 * Sound commissioning (issue #69): the provider abstraction. A provider turns a brief into audio: a hosted model,
 * a local inference server, a specialist agent or wubl's own procedural generator. The commissioning workflow
 * (jobs.ts) depends only on this interface.
 *
 * Capabilities are explicit and say HOW each feature is met, never just yes/no:
 *   native  the provider enforces it (a pitch parameter, a seed, a duration)
 *   prompt  it can only be asked for in words; nothing guarantees it
 *   none    not available
 * wubl itself can correct some things afterwards (pitch, length, level, fades): `feasibility` adds that as
 * `corrected-after`, so nothing claims a precision the provider cannot deliver.
 */
import { durationOf, FAMILY_TYPES, PITCHED_TYPES, soundsIn, type SoundBrief } from './brief.ts';

export type Support = 'native' | 'prompt' | 'none';
export const FEATURES = ['text_to_audio', 'audio_conditioning', 'pitch', 'duration', 'seed', 'negative_prompt', 'variations', 'multisample', 'refinement', 'cancellation', 'loop'] as const;
export type Feature = (typeof FEATURES)[number];

/** What the provider (or its documentation) states about the audio it returns. Unknown stays unknown. */
export interface LicenceInfo {
  readonly license: string;
  readonly commercial_use: 'yes' | 'no' | 'unknown';
  readonly attribution_required: 'yes' | 'no' | 'unknown';
  /** Where the statement comes from (terms URL, "wubl's own code" …), or why it is unknown. */
  readonly basis: string;
}

export interface SoundCapabilities {
  readonly features: Readonly<Record<Feature, Support>>;
  readonly min_duration_seconds: number;
  readonly max_duration_seconds: number;
  readonly max_candidates: number;
  /** Formats the provider delivers (decoded to 48 kHz stereo on arrival). */
  readonly formats: readonly string[];
  readonly execution: 'local' | 'remote';
  /** free: costs nothing; metered: has a price `estimate` can give; unknown: may cost money, amount unknown. */
  readonly cost: 'free' | 'metered' | 'unknown';
  readonly licence: LicenceInfo;
  /** Sound types it is meant for; others are refused before anything is sent. */
  readonly types: readonly string[];
}

export interface SoundEstimate {
  /** Cost in `unit` (credits, USD …); null = cannot be determined. */
  readonly cost: number | null;
  readonly unit: string;
  readonly seconds: number | null;
  readonly basis: string;
}

/** What is sent: the brief, the words a model reads, and (only when authorised) reference audio. */
export interface SoundRequest {
  readonly brief: SoundBrief;
  readonly prompt: string;
  readonly negative: string | null;
  /** Total sounds to make (candidates, or every zone of a multisample). */
  readonly count: number;
  readonly duration_seconds: number;
  readonly seed: number;
  /** Stable per commission: a provider that honours it never charges twice for the same key. */
  readonly idempotency_key: string;
  /** Reference audio for audio-conditioned generation (WAV bytes), only when authorised. */
  readonly conditioning?: { readonly wav: Uint8Array; readonly strength: number };
  /** For a refinement: what the candidate was, and how to change it. */
  readonly refine?: { readonly seed: number | null; readonly instruction: string; readonly preserve: readonly string[] };
}

export interface ProviderJob { readonly id: string; readonly estimated_seconds?: number }

export type ProviderState = 'queued' | 'generating' | 'completed' | 'partial' | 'failed' | 'cancelled';
export interface ProviderJobStatus {
  readonly state: ProviderState;
  readonly completed: number;
  readonly requested: number;
  readonly progress?: number;
  readonly error?: string;
  readonly estimated_remaining_seconds?: number;
}

/** One generated sound as delivered: bytes to decode, plus what the provider says about it. */
export interface GeneratedAudio {
  readonly index: number;
  readonly bytes: Uint8Array;
  /** wav, flac, mp3, ogg, pcm_f32 … (decided by the provider, checked on decode). */
  readonly format: string;
  readonly model?: string;
  readonly seed?: number;
  /** For a multisample zone: where it sits. */
  readonly zone?: { readonly root: number; readonly velocity: number; readonly rr: number };
  readonly error?: string;
}

export interface SoundRefinement extends SoundRequest { readonly parent: { readonly candidate: string; readonly seed: number | null } }

export interface SoundProvider {
  readonly id: string;
  readonly name: string;
  capabilities(): Promise<SoundCapabilities>;
  estimate?(request: SoundRequest): Promise<SoundEstimate>;
  submit(request: SoundRequest, signal?: AbortSignal): Promise<ProviderJob>;
  status(jobId: string): Promise<ProviderJobStatus>;
  results(jobId: string): Promise<GeneratedAudio[]>;
  cancel?(jobId: string): Promise<void>;
  refine?(request: SoundRefinement, signal?: AbortSignal): Promise<ProviderJob>;
  /** Jobs survive a page reload on the provider's side (it can be asked for status later). */
  readonly resumable?: boolean;
}

/** How a requested feature will be met. */
export type Outcome = 'guaranteed' | 'corrected-after' | 'requested-only' | 'not-requested' | 'unsupported';
export interface FeasibilityItem { readonly feature: string; readonly outcome: Outcome; readonly note?: string }
export interface Feasibility {
  readonly ok: boolean;
  readonly items: readonly FeasibilityItem[];
  /** Hard problems: the request cannot be sent as is. */
  readonly blockers: readonly string[];
}

/** Which of the brief's wishes this provider can meet, and how. */
export function feasibility(b: SoundBrief, caps: SoundCapabilities): Feasibility {
  const f = caps.features;
  const items: FeasibilityItem[] = [];
  const blockers: string[] = [];
  const dur = durationOf(b);
  if (!caps.types.includes(b.type)) blockers.push(`${b.type} is not something this provider makes (it makes ${caps.types.join(', ')})`);
  if (f.text_to_audio === 'none' && f.audio_conditioning === 'none') blockers.push('this provider takes neither text nor audio');
  if (dur > caps.max_duration_seconds) blockers.push(`${dur.toFixed(1)} s is longer than this provider makes (${caps.max_duration_seconds} s)`);
  const n = soundsIn(b);
  if (!FAMILY_TYPES.has(b.type) && n > caps.max_candidates) blockers.push(`${n} candidates: this provider makes at most ${caps.max_candidates} per request`);
  if (FAMILY_TYPES.has(b.type) && b.type === 'multisample' && f.multisample !== 'native') blockers.push('multisampled instruments need a provider that makes consistent families (multisample: native)');

  const pitchWanted = b.musical.root !== undefined || PITCHED_TYPES.has(b.type);
  if (pitchWanted) {
    items.push(f.pitch === 'native'
      ? { feature: 'pitch', outcome: 'guaranteed' }
      : { feature: 'pitch', outcome: 'corrected-after', note: `${f.pitch === 'prompt' ? 'asked for in words only' : 'cannot be asked for'}; wubl measures the result and can retune a clearly pitched candidate (sound correct), but a sound with no clear pitch cannot be fixed` });
  }
  if (dur < caps.min_duration_seconds) items.push({ feature: 'duration', outcome: 'corrected-after', note: `the provider makes at least ${caps.min_duration_seconds} s; wubl trims to ${dur.toFixed(2)} s afterwards` });
  else items.push({ feature: 'duration', outcome: f.duration === 'native' ? 'guaranteed' : 'corrected-after', ...(f.duration === 'native' ? {} : { note: 'length is trimmed or faded afterwards; a sound that is too short cannot be lengthened' }) });
  if (b.musical.attack_ms || b.musical.decay_ms) items.push({ feature: 'envelope', outcome: caps.execution === 'local' && f.pitch === 'native' ? 'guaranteed' : 'requested-only', note: 'attack and decay are measured afterwards and reported against the brief' });
  if (b.seed !== undefined) items.push({ feature: 'seed', outcome: f.seed === 'native' ? 'guaranteed' : 'unsupported', ...(f.seed === 'native' ? {} : { note: 'the provider ignores seeds: the same brief gives different sounds' }) });
  if (b.negative_prompt || Object.keys(b.constraints).length) items.push({ feature: 'constraints', outcome: f.negative_prompt === 'native' ? 'requested-only' : f.text_to_audio === 'none' ? 'unsupported' : 'requested-only', note: 'dry, isolated and the negative prompt are requested; wubl checks noise, silence and tails afterwards but cannot prove there is no reverb or background' });
  if (b.reference_sample || b.context?.reference_audio) items.push({ feature: 'reference audio', outcome: f.audio_conditioning === 'none' ? 'unsupported' : 'requested-only', ...(f.audio_conditioning === 'none' ? { note: 'this provider cannot take audio: the reference is described in words instead' } : {}) });
  if (b.type === 'loop') items.push({ feature: 'loop', outcome: f.loop === 'native' ? 'guaranteed' : f.loop === 'prompt' ? 'requested-only' : 'unsupported' });
  return { ok: blockers.length === 0, items, blockers };
}

/** The common shape a provider's capabilities are checked against: anything missing reads as none. */
export function fullFeatures(partial: Partial<Record<Feature, Support>>): Record<Feature, Support> {
  return Object.fromEntries(FEATURES.map((k) => [k, partial[k] ?? 'none'])) as Record<Feature, Support>;
}

/** Check capabilities a provider sent (an HTTP sound server's are untrusted JSON). */
export function parseCapabilities(v: unknown): SoundCapabilities {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const feats = (o.features && typeof o.features === 'object' ? o.features : {}) as Record<string, unknown>;
  const features = fullFeatures(Object.fromEntries(FEATURES.map((k) => [k, feats[k] === 'native' || feats[k] === 'prompt' ? feats[k] : 'none'])) as Record<Feature, Support>);
  const n = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d);
  const strs = (x: unknown, d: readonly string[]) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').map((s) => s.slice(0, 40)).slice(0, 20) : d);
  const lic = (o.licence && typeof o.licence === 'object' ? o.licence : {}) as Record<string, unknown>;
  const tri = (x: unknown) => (x === 'yes' || x === 'no' ? x : 'unknown');
  return {
    features,
    min_duration_seconds: n(o.min_duration_seconds, 0, 600, 0),
    max_duration_seconds: n(o.max_duration_seconds, 0.1, 600, 10),
    max_candidates: Math.round(n(o.max_candidates, 1, 16, 1)),
    formats: strs(o.formats, ['wav']),
    execution: o.execution === 'local' ? 'local' : 'remote',
    cost: o.cost === 'free' || o.cost === 'metered' ? o.cost : 'unknown',
    licence: {
      license: typeof lic.license === 'string' ? lic.license.slice(0, 80) : 'unknown',
      commercial_use: tri(lic.commercial_use), attribution_required: tri(lic.attribution_required),
      basis: typeof lic.basis === 'string' ? `stated by the server: ${lic.basis.slice(0, 200)}` : 'the server did not say',
    },
    types: strs(o.types, ['one-shot', 'pitched-one-shot', 'percussion', 'sustained', 'texture', 'foley', 'transition']),
  };
}
