/**
 * Sound commissioning (issue #69): what may be generated, by whom, for how much. The musician's settings live in
 * this browser profile (localStorage `wubl.sound`), never in the project and never in anything an agent reads
 * except as the decision it leads to.
 *
 * Rules, in order:
 *   - SUGGEST mode drafts briefs and estimates only.
 *   - A provider must be enabled. Local-only refuses every remote provider.
 *   - Remote generation needs `allow_remote`; sending audio (a reference, a candidate to refine) to a remote
 *     provider needs `allow_audio_sharing` too.
 *   - Count, length and refinement limits hold for everyone.
 *   - Anything that costs money needs the musician's approval, in every mode, AUTOPILOT included, unless it fits a
 *     budget the musician pre-approved for this project. A cost that cannot be determined is never pre-approved:
 *     it always waits for an approval that says so, unless the musician turned on `auto_approve`, which approves
 *     every request that would wait (jobs.ts applies it; the limits above still refuse what is over them).
 *   - Nothing here can be changed by an agent (the tool has no action for it).
 */
import type { SoundCapabilities, SoundEstimate } from './provider.ts';

export interface SoundSettings {
  /** Providers the musician turned on, by id. The procedural one is on unless turned off. */
  readonly enabled: Readonly<Record<string, boolean>>;
  readonly local_only: boolean;
  readonly allow_remote: boolean;
  readonly allow_audio_sharing: boolean;
  /** Per unit (credits, USD …): the most one request may cost, and the most one project may spend. 0 = no limit set. */
  readonly max_cost_per_request: Readonly<Record<string, number>>;
  readonly max_cost_per_project: Readonly<Record<string, number>>;
  /** Per unit: what an agent may spend on this machine's projects without asking each time (0 = always ask). */
  readonly preapproved_per_project: Readonly<Record<string, number>>;
  readonly max_candidates: number;
  readonly max_refinements: number;
  readonly max_concurrent: number;
  readonly max_duration_seconds: number;
  /** Megabytes the not-yet-adopted candidates may take in the sample store. */
  readonly candidate_storage_mb: number;
  /** Days an unadopted candidate is kept. */
  readonly keep_days: number;
  readonly timeout_seconds: number;
  /** Refuse providers whose licence for commercial use is unknown. */
  readonly require_known_licence: boolean;
  /** Keep the brief and the prompt in each generated sample's provenance. */
  readonly keep_prompts: boolean;
  /** Approve, in the musician's name, every request that would wait for approval ("Auto approve sample commissions"). */
  readonly auto_approve: boolean;
}

export const DEFAULT_SETTINGS: SoundSettings = {
  enabled: { 'wubl-procedural': true },
  local_only: false, allow_remote: false, allow_audio_sharing: false,
  max_cost_per_request: {}, max_cost_per_project: {}, preapproved_per_project: {},
  max_candidates: 8, max_refinements: 6, max_concurrent: 2, max_duration_seconds: 30,
  candidate_storage_mb: 64, keep_days: 7, timeout_seconds: 180,
  require_known_licence: false, keep_prompts: true, auto_approve: false,
};

const KEY = 'wubl.sound';
export function loadSettings(storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): SoundSettings {
  try {
    const raw = storage?.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<SoundSettings>) };
  } catch { /* unreadable: defaults */ }
  return DEFAULT_SETTINGS;
}
export function saveSettings(s: SoundSettings, storage: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): void {
  storage?.setItem(KEY, JSON.stringify(s));
}

export type Actor = 'agent' | 'you';
export type Mode = 'suggest' | 'assist' | 'collaborate' | 'autopilot';

export interface Ask {
  readonly actor: Actor;
  readonly mode: Mode;
  readonly provider: string;
  readonly caps: SoundCapabilities;
  readonly estimate: SoundEstimate | null;
  readonly count: number;
  readonly seconds: number;
  /** Audio leaves the machine with the request (reference or refinement source). */
  readonly sendsAudio: boolean;
  /** Spent (or committed) so far on this project, per unit. */
  readonly spent: Readonly<Record<string, number>>;
  readonly refinementDepth: number;
}

export type Decision =
  | { readonly allow: true; readonly approval: null }
  | { readonly allow: true; readonly approval: { readonly reason: string; readonly unknownCost: boolean } }
  | { readonly allow: false; readonly reason: string };

/** Check before an estimate too. A server can receive the entire reference WAV in either request. */
export function providerRefusal(s: SoundSettings, provider: string, caps: SoundCapabilities | null, sendsAudio: boolean): string | null {
  if (!s.enabled[provider]) return `provider ${provider} is not enabled (SAMPLES › GENERATE › PROVIDERS)`;
  if (caps?.execution === 'local') return null;
  if (s.local_only) return 'the musician allows local generation only';
  if (!s.allow_remote) return 'remote generation is off: the musician can allow it in SAMPLES › GENERATE › PROVIDERS';
  if (sendsAudio && !s.allow_audio_sharing) return 'sending audio to a remote provider is not allowed: refine by prompt instead, or ask the musician to allow audio sharing';
  return null;
}

/** Whether a commission may go ahead now, must wait for the musician, or is refused (with why). */
export function decide(s: SoundSettings, a: Ask): Decision {
  if (a.actor === 'agent' && a.mode === 'suggest') return { allow: false, reason: 'SUGGEST mode: draft the brief and estimate it (sound estimate); the musician commissions it or changes the mode' };
  const refusal = providerRefusal(s, a.provider, a.caps, a.sendsAudio);
  if (refusal) return { allow: false, reason: refusal };
  if (s.require_known_licence && a.caps.licence.commercial_use === 'unknown') return { allow: false, reason: 'the musician requires a known licence, and this provider\'s is unknown' };
  if (a.count > s.max_candidates) return { allow: false, reason: `${a.count} sounds: the limit is ${s.max_candidates} per request (a multisample counts every zone; the musician sets the limit)` };
  if (a.seconds > s.max_duration_seconds) return { allow: false, reason: `${a.seconds.toFixed(1)} s: the limit is ${s.max_duration_seconds} s per sound` };
  if (a.refinementDepth > s.max_refinements) return { allow: false, reason: `refined ${a.refinementDepth} times: the limit is ${s.max_refinements}` };

  if (a.caps.cost === 'free') return { allow: true, approval: null };
  const est = a.estimate;
  if (!est || est.cost === null) {
    return { allow: true, approval: { reason: `the cost of this request cannot be determined (${est?.basis ?? 'no estimate'}): approve only if that is acceptable`, unknownCost: true } };
  }
  const unit = est.unit, spent = a.spent[unit] ?? 0;
  const perReq = s.max_cost_per_request[unit] ?? 0, perProject = s.max_cost_per_project[unit] ?? 0;
  if (perReq > 0 && est.cost > perReq) return { allow: false, reason: `about ${est.cost} ${unit}: over the ${perReq} ${unit} per-request limit` };
  if (perProject > 0 && spent + est.cost > perProject) return { allow: false, reason: `about ${est.cost} ${unit} with ${spent} spent: over the ${perProject} ${unit} limit for this project` };
  const pre = s.preapproved_per_project[unit] ?? 0;
  if (pre > 0 && spent + est.cost <= pre) return { allow: true, approval: null };
  return { allow: true, approval: { reason: `costs about ${est.cost} ${unit} (${est.basis})`, unknownCost: false } };
}
