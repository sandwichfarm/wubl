// How the module workbench talks to a module under test. In the studio a Driver is a quarantine frame (sandboxed,
// never routed to the mixer); in unit tests it is the device core in-process. Either way the module only sees the
// protocol: configure, then render calls with events and (for effects) input.

import type { DeviceEvent, Hello, ReportMessage } from '@wubl/protocol';

export const SR = 48000;
/** Frames per render call while testing (the protocol allows up to 8192): fewer round trips, steadier timing. */
export const BIG = 4096;

export interface Rendered { readonly pcm: Float32Array; readonly ms: number | null }

export interface Driver {
  readonly hello: Hello;
  /** A fresh processor: the module's `create` runs again (state cleared). Params keep the values last sent. */
  reset(): Promise<void>;
  /** Render `frames` (≤ 8192) from absolute frame `t0`; event times are absolute. `input` is interleaved stereo for effects. */
  render(t0: number, frames: number, events: readonly DeviceEvent[], input?: Float32Array): Promise<Rendered>;
  /** Protocol 0.6: the reports the module sent since the last call (validated; none unless it declared reports). */
  reports?(): ReportMessage[];
  close(): void;
}

/** Opens a new, independent instance of the module under test. */
export type Opener = () => Promise<Driver>;

export interface Plan {
  readonly frames: number;
  readonly events?: readonly DeviceEvent[];
  /** Interleaved stereo, `frames` long (effects). */
  readonly input?: Float32Array;
  /** Frames per render call (default {@link BIG}). */
  readonly block?: number;
  /** Param values sent at frame 0, on top of the defaults. */
  readonly params?: Readonly<Record<string, number>>;
}

export interface Played {
  readonly pcm: Float32Array;
  /** Render time each call reported, ms (null when the module's runtime does not report it). */
  readonly ms: readonly (number | null)[];
  readonly block: number;
}

/**
 * Play a plan on a fresh processor: reset, send every param (defaults, then `plan.params`) at frame 0, then render
 * in calls of `block` frames, several in flight at once.
 */
export async function play(d: Driver, plan: Plan): Promise<Played> {
  await d.reset();
  const block = plan.block ?? BIG;
  const params: DeviceEvent[] = d.hello.params.map((p) => ({ t: 0, kind: 'param', id: p.id, value: plan.params?.[p.id] ?? p.default }));
  const events = [...params, ...(plan.events ?? [])].sort((a, b) => a.t - b.t);
  const pcm = new Float32Array(plan.frames * 2);
  const ms: (number | null)[] = [];
  const calls: { t0: number; frames: number }[] = [];
  for (let t0 = 0; t0 < plan.frames; t0 += block) calls.push({ t0, frames: Math.min(block, plan.frames - t0) });
  const FLIGHT = 8;
  for (let i = 0; i < calls.length; i += FLIGHT) {
    const batch = calls.slice(i, i + FLIGHT);
    const out = await Promise.all(batch.map(({ t0, frames }) => {
      const ev = events.filter((e) => e.t >= t0 && e.t < t0 + frames);
      const input = plan.input ? plan.input.subarray(t0 * 2, (t0 + frames) * 2) : d.hello.role === 'effect' ? new Float32Array(frames * 2) : undefined;
      return d.render(t0, frames, ev, input);
    }));
    out.forEach((r, j) => { pcm.set(r.pcm, batch[j]!.t0 * 2); ms.push(r.ms); });
  }
  return { pcm, ms, block };
}

// ---------------------------------------------------------------- test signals (deterministic)

export function sine(frames: number, hz: number, amp: number, from = 0, to = frames): Float32Array {
  const out = new Float32Array(frames * 2);
  for (let i = Math.max(0, from); i < Math.min(frames, to); i++) out[i * 2] = out[i * 2 + 1] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
}

/** White noise in [-amp, amp), xorshift32, the same every time. */
export function noise(frames: number, amp: number, from = 0, to = frames, seed = 0x2545f491): Float32Array {
  const out = new Float32Array(frames * 2);
  let s = seed >>> 0;
  for (let i = Math.max(0, from); i < Math.min(frames, to); i++) {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    out[i * 2] = out[i * 2 + 1] = amp * (s / 2147483648 - 1);
  }
  return out;
}

/** Sum signals of the same length into the first. */
export function mix(a: Float32Array, ...rest: Float32Array[]): Float32Array {
  for (const b of rest) for (let i = 0; i < a.length; i++) a[i] = a[i]! + b[i]!;
  return a;
}
