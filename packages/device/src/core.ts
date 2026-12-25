import {
  PROTOCOL_VERSION,
  decodePcm,
  encodePcm,
  type DeviceEvent,
  type DeviceToShell,
  type Encoding,
  type Hello,
  type NoteFxSpec,
  type PageSpec,
  type ParamSpec,
  type PerformanceSpec,
  type ReportEntry,
  type ReportSummary,
  type PresetSpec,
  type Role,
  type Zone,
  MAX_REPORT_ENTRIES,
} from '@wubl/protocol';
import { acceptsSpans, renderSpan } from './offline-spans.ts';

/** What the core needs of a report collector: a `ReportCollector` (or a `PlayerModel`'s `.report`) is one. */
export interface ReportSource {
  readonly summary: ReportSummary;
  report(opts: { inferred: true }): { readonly entries: readonly ReportEntry[]; readonly summary: ReportSummary; readonly dropped: number };
  /** The frame for entries added without one (undefined: none). */
  stamp(frame: number | undefined): void;
  clear(): void;
}

export interface RenderContext {
  readonly sampleRate: number;
  readonly bpm: number;
  readonly playing: boolean;
  /** WAV export runs faster than real time. Exclude live inputs. */
  readonly offline?: boolean;
  readonly recording?: boolean;
  /** Absolute frame of `out[offset]`. */
  readonly frame: number;
  /** Effects: the input block (interleaved stereo), indexed like `out`. */
  readonly input: Float32Array | null;
  /**
   * Devices that declared `sidechain` (protocol 0.3): the sidechain block
   * (interleaved stereo), indexed like `out`; null when the shell sent none
   * (no source picked), which means silence.
   */
  readonly sidechain: Float32Array | null;
}

/** What a device implements. Everything is called synchronously inside one render. */
export interface DeviceProcessor {
  /** Render `frames` interleaved stereo frames into `out` starting at frame index `offset`. `out` is zeroed. */
  render(out: Float32Array, offset: number, frames: number, ctx: RenderContext): void;
  /** Protocol 0.5: a module-defined `data` event, at its exact sample. The payload is opaque to the protocol: validate it. */
  data?(data: unknown): void;
  dispose?(): void;
  noteOn?(note: number, vel: number): void;
  noteOff?(note: number): void;
  /** Applied at the exact sample the shell scheduled it. */
  param?(id: string, value: number): void;
  /**
   * A per-note effect (one of `definition.noteFx`) for the note-on of `note`
   * that follows at the same sample: always called before that `noteOn`.
   * Only notes that carry a value get a call; treat the value as pending state
   * consumed by the next `noteOn(note)`, and use the spec's `default` otherwise.
   */
  noteFx?(note: number, id: string, value: number): void;
  /**
   * Protocol 0.4, devices that declared `samples`: the zone the note-on of
   * `note` that follows at the same sample plays. `pcm` is the stored sample
   * (interleaved stereo), or null when it has not arrived yet.
   */
  zone?(note: number, zone: Zone, pcm: Float32Array | null): void;
  /**
   * The absolute frame (the render's `t0` clock) of the events applied next: called just before each
   * `noteOn`, `noteOff`, `param`, `noteFx`, `zone` or `panic`, at the sample it lands on. A device uses
   * it to place an event in time without depending on block size (`StableVariation.at`).
   */
  at?(frame: number): void;
  /** Release everything now. */
  panic?(): void;
  getState?(): unknown;
  setState?(state: unknown): void;
  /**
   * Protocol 0.6, devices whose definition declares `reports`: the collector holding this processor's
   * performance report entries (a `PlayerModel`'s `.report`, or a `ReportCollector` of its own). After each
   * render that added entries, the core sends them to the shell as one `report` message (just before the
   * block) and clears the collector. Entries added without a frame get the frame of the event being applied
   * (or of the stretch being rendered). Ignored unless the definition declares `reports`.
   */
  readonly reports?: ReportSource | null;
}

export interface DeviceDefinition {
  /** Opt into contiguous offline calls with separate, fixed-size input and output views. */
  readonly offlineSpans?: boolean;
  readonly name: string;
  readonly role: Role;
  readonly params: readonly ParamSpec[];
  readonly pages: readonly PageSpec[];
  readonly color?: string;
  readonly voices?: readonly string[];
  /** Per-note effects (protocol 0.2), sent in `hello`; delivered through `DeviceProcessor.noteFx`. */
  readonly noteFx?: readonly NoteFxSpec[];
  /** Protocol 0.3: take a sidechain (modulator) input, delivered as `RenderContext.sidechain`. */
  readonly sidechain?: boolean;
  /** Protocol 0.4: the device plays samples the shell loads (`sample.load`) and picks per note (`zone`). */
  readonly samples?: boolean;
  /**
   * The delay this device adds to its output, in frames (sent in `hello`; the shell aligns the rest of the mix).
   * A device built on the SDK's `Oversampler` or `Convolver` sets it from their `.latency` (summed when chained,
   * at the configured rate). Absent or 0: none. A whole number, at most 48000.
   */
  readonly latency?: number;
  /**
   * Factory presets, sent in `hello` so the shell lists them (PARAMS › PRESET, BROWSER, agent tools). Keep one
   * list: a surface that draws its own preset picker should read this same array, so the two cannot drift.
   */
  readonly presets?: readonly PresetSpec[];
  readonly surface?: { readonly w: number; readonly h: number };
  /**
   * Protocol 0.6: what the instrument can play (range, articulations, expression, performer modes, polyphony),
   * sent in `hello` for agents writing for it (LI-001 §13.1). Ids it names must be params / noteFx of this device.
   */
  readonly performance?: PerformanceSpec;
  /** Protocol 0.6: send performance reports from `DeviceProcessor.reports` (LI-001 §13.2). */
  readonly reports?: boolean;
  /** Encodings this device can speak, best first. Default: both. */
  readonly encodings?: readonly Encoding[];
  /** `samples` (protocol 0.4): every sample the shell loaded, by id, interleaved stereo. */
  create(env: { sampleRate: number; blockFrames: number; samples: ReadonlyMap<string, Float32Array> }): DeviceProcessor;
}

/** Live values the surface reads: current params and recent note activity. */
export interface DeviceView {
  readonly params: Readonly<Record<string, number>>;
  /** Note → last on time (performance.now() at render). */
  readonly activity: ReadonlyMap<number, number>;
}

/**
 * The transport-free heart of a device: turns protocol messages into calls on
 * the processor and replies. Pure enough to run under Node, which is how the
 * conformance harness tests a device without a browser.
 */
/** What `createDeviceCore` returns: the device side of the protocol, transport-free. */
export interface DeviceCore {
  readonly hello: Hello;
  view(): DeviceView;
  start(): void;
  /** Report a parameter change made on the surface. The shell echoes it back as a scheduled event. */
  setParam(id: string, value: number): void;
  handle(payload: unknown): void;
  dispose(): void;
}

type OutputOwnership = 'owned' | 'cloned-on-send';

function renderBuffers(ownership: OutputOwnership) {
  let scratch = new Float32Array(0);
  return function outputBuffer(frames: number, encoding: Encoding): Float32Array {
    // Strings and the frame's synchronous MessagePort clone own their outputs.
    // A retaining in-process receiver needs a fresh buffer for every block.
    if (encoding === 'f32' && ownership === 'owned') return new Float32Array(frames * 2);
    if (scratch.length !== frames * 2) scratch = new Float32Array(frames * 2);
    else scratch.fill(0);
    return scratch;
  };
}

function deviceHello(def: DeviceDefinition): Hello {
  return {
    type: 'hello',
    protocol: PROTOCOL_VERSION,
    ...(acceptsSpans(def) ? { offlineSpans: true as const } : {}),
    name: def.name,
    role: def.role,
    params: def.params,
    pages: def.pages,
    encodings: def.encodings ?? ['f32', 'i16b64'],
    ...(def.surface ? { surface: def.surface } : {}),
    ...(def.color ? { color: def.color } : {}),
    ...(def.voices ? { voices: def.voices } : {}),
    ...(def.noteFx && def.noteFx.length > 0 ? { noteFx: def.noteFx } : {}),
    ...(def.sidechain ? { sidechain: true as const } : {}),
    ...(def.samples ? { samples: true as const } : {}),
    ...(def.latency && def.latency > 0 ? { latency: Math.min(48000, Math.round(def.latency)) } : {}),
    ...(def.performance ? { performance: def.performance } : {}),
    ...(def.reports === true ? { reports: true as const } : {}),
    ...(def.presets && def.presets.length > 0 ? { presets: def.presets } : {}),
  };
}

/** A receiver owns each block by default. Only a transport that takes its own
 * snapshot before send returns may borrow the render buffer. */
export function createDeviceCore(def: DeviceDefinition, send: (m: DeviceToShell) => void, clock: () => number = () => 0,
  output: OutputOwnership = 'owned'): DeviceCore {
  let proc: DeviceProcessor | null = null;
  let encoding: Encoding = 'f32';
  let sampleRate = 48000;
  let blockFrames = 512;
  const values: Record<string, number> = Object.fromEntries(def.params.map((p) => [p.id, p.default]));
  const activity = new Map<number, number>();
  const outputBuffer = renderBuffers(output);

  const hello = deviceHello(def);
  /** Samples by id (protocol 0.4). Kept across reconfigures. */
  const samples = new Map<string, Float32Array>();
  /** At most this many frames across all samples (about 256 MB of stereo f32). */
  const SAMPLE_BUDGET = 32 * 1024 * 1024;
  let sampleFrames = 0;
  const fxIds = new Set((def.noteFx ?? []).map((f) => f.id));

  function apply(e: DeviceEvent): void {
    if (!proc) return;
    switch (e.kind) {
      case 'data': proc.data?.(e.data); break;
      case 'on': proc.noteOn?.(e.note, e.vel); activity.set(e.note, clock()); break;
      case 'off': proc.noteOff?.(e.note); break;
      case 'param': if (e.id in values) { values[e.id] = e.value; proc.param?.(e.id, e.value); } break;
      case 'fx': if (fxIds.has(e.id) && Number.isFinite(e.value)) proc.noteFx?.(e.note, e.id, e.value); break;
      case 'zone':
        if (def.samples && typeof e.sample === 'string' && Number.isFinite(e.start) && Number.isFinite(e.frames) && Number.isFinite(e.semis) && Number.isFinite(e.gain)) {
          proc.zone?.(e.note, { sample: e.sample, start: e.start, frames: e.frames, semis: e.semis, gain: e.gain, ...(e.reverse ? { reverse: true } : {}) }, samples.get(e.sample) ?? null);
        }
        break;
      case 'panic': proc.panic?.(); break;
    }
  }

  function render(m: Record<string, unknown>): void {
    const t0 = m.t0 as number;
    const frames = m.frames as number;
    if (!proc || !Number.isInteger(t0) || !Number.isInteger(frames) || frames <= 0 || frames > 8192) return;
    const events = Array.isArray(m.events) ? (m.events as DeviceEvent[]) : [];
    const input = def.role === 'effect' ? decodePcm(m.input, frames) : null;
    // A malformed or wrong-length sidechain is treated as silence, never as a fault.
    const sidechain = def.sidechain && m.sidechain !== undefined ? decodePcm(m.sidechain, frames) : null;
    const out = outputBuffer(frames, encoding);
    const ctx = { sampleRate, frame:t0, bpm: Number(m.bpm) || 120, playing: m.playing === true, offline: m.offline === true, recording: m.recording === true, input, sidechain };
    let cursor = 0;
    const c0 = clock();
    if (m.offlineBlockFrames !== undefined && hello.offlineSpans) {
      renderSpan(proc, m, out, ctx, { blockFrames, encoding, effect: def.role === 'effect' });
      send({ type: 'block', t0, frames, pcm: out, ms: clock() - c0 });
      return;
    }
    // Protocol 0.6: only a device that declared reports has its collector stamped and drained.
    const rc = def.reports === true ? proc.reports ?? null : null;
    for (const e of events) {
      const at = Math.min(frames, Math.max(cursor, e.t - t0));
      if (at > cursor) { rc?.stamp(t0 + cursor); proc.render(out, cursor, at - cursor, { ...ctx, frame: t0 + cursor }); cursor = at; }
      proc.at?.(t0 + at);
      rc?.stamp(t0 + at);
      apply(e);
    }
    if (cursor < frames) { rc?.stamp(t0 + cursor); proc.render(out, cursor, frames - cursor, cursor ? { ...ctx, frame: t0 + cursor } : ctx); }
    const ms = clock() - c0;
    if (rc) {
      rc.stamp(undefined);
      const s = rc.summary;
      if (s.inferred + s.adjusted + s.infeasible + s.limited > 0) {
        const r = rc.report({ inferred: true });
        const cut = Math.max(0, r.entries.length - MAX_REPORT_ENTRIES);
        send({ type: 'report', t0, frames, entries: cut ? r.entries.slice(cut) : r.entries, summary: r.summary, dropped: r.dropped + cut });
        rc.clear();
      }
    }
    const pcm = encoding === 'f32' ? out : encodePcm(out, encoding);
    send({ type: 'block', t0, frames, pcm, ms });
  }

  return {
    hello,
    view: (): DeviceView => ({ params: values, activity }),
    start(): void { send(hello); },
    dispose() {
      proc?.dispose?.();
      proc = null;
    },
    /** Report a parameter change made on the surface. The shell echoes it back as a scheduled event. */
    setParam(id: string, value: number): void { send({ type: 'param', id, value }); },
    handle(payload: unknown): void {
      if (typeof payload !== 'object' || payload === null) return;
      const m = payload as Record<string, unknown>;
      try {
        switch (m.type) {
          case 'configure':
            sampleRate = Number(m.sampleRate) || 48000;
            encoding = m.encoding === 'i16b64' ? 'i16b64' : 'f32';
            proc?.dispose?.();
            blockFrames = Number(m.blockFrames) || 512;
            proc = def.create({ sampleRate, blockFrames, samples });
            for (const p of def.params) proc.param?.(p.id, values[p.id]!);
            send({ type: 'ready' });
            break;
          case 'render': render(m); break;
          case 'sample.load': {
            if (!def.samples || typeof m.id !== 'string' || !(m.pcm instanceof Float32Array)) break;
            const frames = m.pcm.length >> 1;
            if (frames !== m.frames || samples.has(m.id) || sampleFrames + frames > SAMPLE_BUDGET) break;
            samples.set(m.id, m.pcm);
            sampleFrames += frames;
            break;
          }
          case 'sample.drop': {
            const pcm = typeof m.id === 'string' ? samples.get(m.id) : undefined;
            if (pcm) { samples.delete(m.id as string); sampleFrames -= pcm.length >> 1; }
            break;
          }
          case 'state.get': send({ type: 'state', id: String(m.id), state: { params: { ...values }, device: proc?.getState?.() ?? null } }); break;
          case 'state.set': {
            const s = m.state as { params?: Record<string, number>; device?: unknown } | null;
            if (s?.params) for (const [k, v] of Object.entries(s.params)) if (k in values && typeof v === 'number') { values[k] = v; proc?.param?.(k, v); }
            if (s?.device != null) proc?.setState?.(s.device);
            break;
          }
        }
      } catch (err) {
        send({ type: 'fault', message: err instanceof Error ? err.message : String(err) });
      }
    },
  };
}
