import { decodePcm, encodePcm, MAX_REPORT_ENTRIES, type DeviceEvent, type DeviceToShell, type Encoding, type Render } from '@wubl/protocol';
import type { DeviceProcessor, RenderContext, ReportSource } from './core.ts';
import { renderSpan } from './offline-spans.ts';

type DirectRender = Omit<Render, 'input' | 'sidechain'> & {
  readonly input?: Float32Array;
  readonly sidechain?: Float32Array;
  readonly destination: Float32Array;
};

export interface BlockRenderer {
  direct(work: DirectRender): void;
  message(work: Record<string, unknown>): void;
}

interface Playback {
  processor: DeviceProcessor;
  sampleRate: number;
  blockFrames: number;
  encoding: Encoding;
  effect: boolean;
  sidechain: boolean;
  offlineSpans: boolean;
  reports: boolean;
  allocate(frames: number, encoding: Encoding): Float32Array;
  clock(): number;
  send(message: DeviceToShell): void;
  apply(event: DeviceEvent): void;
}

function report(rc: ReportSource, send: Playback['send'], t0: number, frames: number): void {
  rc.stamp(undefined);
  const s = rc.summary;
  if (s.inferred + s.adjusted + s.infeasible + s.limited > 0) {
    const r = rc.report({ inferred: true });
    const cut = Math.max(0, r.entries.length - MAX_REPORT_ENTRIES);
    send({ type: 'report', t0, frames, entries: cut ? r.entries.slice(cut) : r.entries, summary: r.summary, dropped: r.dropped + cut });
    rc.clear();
  }
}

/** Bind the configuration once. Both transports use the identical event and DSP order. */
export function createBlockRenderer(config: Playback): BlockRenderer {
  const { processor, sampleRate, effect, encoding, clock, apply, send } = config;

  // The trusted native endpoint times the entire callback. Only older messages carry a device clock.
  function elapsed(begin?: number): number | undefined {
    return begin === undefined ? undefined : clock() - begin;
  }

  function run(m: Record<string, unknown>, out: Float32Array, input: Float32Array | null,
    sidechain: Float32Array | null, timed = false): number | undefined {
    const t0 = m.t0 as number;
    const frames = m.frames as number;
    const ctx: RenderContext = {
      sampleRate, frame: t0, bpm: Number(m.bpm) || 120, playing: m.playing === true,
      offline: m.offline === true, recording: m.recording === true, input, sidechain,
    };
    const begin = timed ? clock() : undefined;
    if (m.offlineBlockFrames !== undefined && config.offlineSpans) {
      renderSpan(processor, m, out, ctx, config);
      return elapsed(begin);
    }
    const rc = config.reports ? processor.reports : null;
    const events: readonly DeviceEvent[] = Array.isArray(m.events) ? m.events : [];
    let cursor = 0;
    for (const e of events) {
      const at = Math.min(frames, Math.max(cursor, e.t - t0));
      if (at > cursor) {
        rc?.stamp(t0 + cursor);
        processor.render(out, cursor, at - cursor, { ...ctx, frame: t0 + cursor });
        cursor = at;
      }
      processor.at?.(t0 + at);
      rc?.stamp(t0 + at);
      apply(e);
    }
    if (cursor < frames) {
      rc?.stamp(t0 + cursor);
      processor.render(out, cursor, frames - cursor, cursor ? { ...ctx, frame: t0 + cursor } : ctx);
    }
    const ms = elapsed(begin);
    if (rc) report(rc, send, t0, frames);
    return ms;
  }

  return {
    /** Only the private device adapter supplies a validated, fresh zeroed destination. */
    direct(m: DirectRender): void {
      if (encoding !== 'f32') throw new Error('Direct render requires f32');
      run(m, m.destination, effect ? m.input ?? null : null, config.sidechain ? m.sidechain ?? null : null);
    },
    message(m: Record<string, unknown>): void {
      const t0 = m.t0 as number;
      const frames = m.frames as number;
      if (!Number.isInteger(t0) || !Number.isInteger(frames) || frames <= 0 || frames > 8192) return;
      const input = effect ? decodePcm(m.input, frames) : null;
      const sidechain = config.sidechain && m.sidechain !== undefined ? decodePcm(m.sidechain, frames) : null;
      const out = config.allocate(frames, encoding);
      const ms = run(m, out, input, sidechain, true);
      const pcm = encoding === 'f32' ? out : encodePcm(out, encoding);
      send({ type: 'block', t0, frames, pcm, ms });
    },
  };
}
