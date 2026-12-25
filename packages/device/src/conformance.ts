import { PROTOCOL_VERSION, checkHello, checkReport, type Block, type DeviceEvent, type DeviceToShell, type ReportMessage } from '@wubl/protocol';
import { createDeviceCore, type DeviceCore, type DeviceDefinition } from './core.ts';

export interface ConformanceResult {
  readonly ok: boolean;
  readonly checks: readonly { readonly name: string; readonly ok: boolean; readonly detail?: string }[];
  /** Render time per block, ms: the best of 10 runs of 20 blocks (Node, rough). */
  readonly msPerBlock: number;
}

export const SR = 48000;
export const B = 512;

/** What the checks need to know about a device: its hello, or its definition. */
export interface DeviceShape {
  readonly role: 'instrument' | 'effect';
  readonly offlineSpans?: boolean;
  readonly voices?: readonly string[];
  readonly noteFx?: DeviceDefinition['noteFx'];
  readonly sidechain?: boolean;
  readonly samples?: boolean;
  /** Protocol 0.6: the device sends `report` messages. */
  readonly reports?: boolean;
}

/**
 * One fresh, configured device instance, driven synchronously. `out` holds
 * every reply so far (`hello`, then `ready`, then one per message, plus the
 * `report`s a device that declared them sends before a block).
 */
export interface Harness {
  readonly out: DeviceToShell[];
  /** Send a raw shell message; returns the replies it produced. */
  send(msg: unknown): DeviceToShell[];
  /** Render one block; returns its PCM. */
  render(events?: DeviceEvent[], input?: Float32Array, playing?: boolean, sidechain?: Float32Array): Float32Array;
  readonly t: number;
}

/**
 * Wrap any synchronous transport (a device core in this process, or a module
 * frame in a browser) as a {@link Harness}. `out` must already hold the
 * device's `hello`; this sends `configure`.
 */
export function harnessOver(out: DeviceToShell[], deliver: (msg: unknown) => void): Harness {
  const reports = (out[0] as { reports?: unknown } | undefined)?.reports === true;
  const send = (msg: unknown) => { const before = out.length; deliver(msg); return out.slice(before); };
  send({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: SR, blockFrames: B, channels: 2, encoding: 'f32' });
  let t = 0;
  return {
    out,
    send,
    render(events: DeviceEvent[] = [], input?: Float32Array, playing = true, sidechain?: Float32Array): Float32Array {
      const replies = send({ type: 'render', t0: t, frames: B, events, bpm: 120, playing, ...(input ? { input } : {}), ...(sidechain ? { sidechain } : {}) });
      const block = replies.find((m): m is Block => m.type === 'block');
      if (!onlyBlock(replies, reports)) throw new Error(`expected exactly one block reply${reports ? ' (after any reports)' : ''}, got ${replies.map((r) => r.type).join(',') || 'none'}`);
      if (!block) throw new Error('no block');
      if (block.t0 !== t || block.frames !== B) throw new Error(`block t0/frames ${block.t0}/${block.frames}, wanted ${t}/${B}`);
      if (!(block.pcm instanceof Float32Array) || block.pcm.length !== B * 2) throw new Error('block pcm is not B×2 Float32');
      t += B;
      return block.pcm;
    },
    get t() { return t; },
  };
}

/** Drive a device through the protocol headlessly and collect every reply. */
export function harness(def: DeviceDefinition): Harness & { readonly core: DeviceCore } {
  const out: DeviceToShell[] = [];
  const core = createDeviceCore(def, (m) => out.push(m));
  core.start();
  return Object.assign(harnessOver(out, core.handle), { core });
}

/**
 * A render's replies: exactly one `block`, last. Only a device that declared `reports` (protocol 0.6) may send
 * anything else, and then only `report`s, before the block.
 */
export function onlyBlock(replies: readonly DeviceToShell[], reports: boolean): boolean {
  if (replies.length === 0 || replies[replies.length - 1]!.type !== 'block') return false;
  return replies.slice(0, -1).every((m) => reports && m.type === 'report');
}

function firstNonZero(pcm: Float32Array): number {
  for (let i = 0; i < pcm.length; i++) if (pcm[i] !== 0) return i >> 1;
  return -1;
}

/**
 * The checks a wubl device must pass before the shell can trust it:
 * protocol shape, sample-exact event placement, finite bounded output,
 * determinism (export equals playback), and a render-time budget.
 */
export function checkDevice(def: DeviceDefinition, opts: { note?: number; budgetMs?: number } = {}): ConformanceResult {
  return runChecks(def, () => harness(def), opts);
}

/** A grouped request must preserve the samples of the same independent processor calls. */
function checkOfflineSpan(make: () => Harness, effect: boolean, note: number) {
  const grouped = make();
  const separate = make();
  const input = effect ? Float32Array.from({ length: 4 * B }, (_, i) => Math.sin(i / 11) * 0.3) : undefined;
  const request = { type: 'render', offline: true, events: [], bpm: 120, playing: true, frames: B };
  const first = { ...request, t0: 0, events: effect ? [] : [{ t: 0, kind: 'on', note, vel: 0.8 }] };
  for (const h of [grouped, separate]) h.send({ ...first, input: input?.slice(0, B * 2) });
  const replies = grouped.send({ ...request, t0: B, frames: 2 * B, offlineBlockFrames: B, input });
  const a = replies[0];
  if (replies.length !== 1 || a?.type !== 'block' || a.t0 !== B || a.frames !== 2 * B ||
      !(a.pcm instanceof Float32Array) || a.pcm.length !== B * 4) return 'invalid grouped block';
  for (const offset of [0, B]) {
    const piece = input?.slice(offset * 2, (offset + B) * 2);
    const [b] = separate.send({ ...request, t0: B + offset, input: piece });
    if (b?.type !== 'block' || !(b.pcm instanceof Float32Array) || b.pcm.length !== B * 2) return 'invalid reference block';
    const span = a.pcm;
    if (!b.pcm.every((x, i) => Number.isFinite(x) && Object.is(x, span[offset * 2 + i]))) return 'offline samples differ';
  }
  return true;
}

/**
 * The same checks against any transport. `@wubl/conformance` runs them over
 * NAP-FLOW against a built module in a browser, one fresh frame per harness.
 */
export function runChecks(def: DeviceShape, make: () => Harness, opts: { note?: number; budgetMs?: number } = {}): ConformanceResult {
  const checks: { name: string; ok: boolean; detail?: string }[] = [];
  const check = (name: string, fn: () => true | string) => {
    try { const r = fn(); checks.push(r === true ? { name, ok: true } : { name, ok: false, detail: r }); }
    catch (e) { checks.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) }); }
  };
  const note = opts.note ?? (def.voices ? 36 : 60);
  let ms = 0;

  check('hello is valid', () => {
    const h = make();
    const hello = checkHello(h.out[0]);
    return typeof hello === 'string' ? hello : true;
  });
  check('configure is answered with ready', () => {
    const h = make();
    return h.out[1]?.type === 'ready' ? true : `got ${h.out[1]?.type ?? 'nothing'}`;
  });
  check('one block per render, right shape', () => { const h = make(); h.render(); h.render(); return true; });
  if (def.offlineSpans) check('offline grouping preserves each block', () => checkOfflineSpan(make, def.role === 'effect', note));

  if (def.role === 'instrument') {
    check('note-on lands on its exact sample', () => {
      const h = make();
      const k = 137;
      h.render();
      const pcm = h.render([{ t: h.t + k, kind: 'on', note, vel: 1 }]);
      const first = firstNonZero(pcm);
      if (first === -1) return 'no sound after note-on';
      return first === k ? true : `first sound at ${first}, wanted ${k}`;
    });
    check('silent before any note', () => {
      const h = make();
      return firstNonZero(h.render()) === -1 ? true : 'output without a note';
    });
    check('panic silences within one block', () => {
      const h = make();
      h.render([{ t: 0, kind: 'on', note, vel: 1 }]);
      h.render([{ t: h.t, kind: 'panic' }]);
      const pcm = h.render();
      let peak = 0; for (const v of pcm) peak = Math.max(peak, Math.abs(v));
      return peak < 1e-3 ? true : `peak ${peak.toFixed(4)} after panic`;
    });
  } else {
    check('passes signal (impulse in → something out)', () => {
      const h = make();
      const x = new Float32Array(B * 2); x[0] = 1; x[1] = 1;
      let energy = 0;
      for (const v of h.render([], x)) energy += v * v;
      for (let i = 0; i < 20; i++) for (const v of h.render([], new Float32Array(B * 2))) energy += v * v;
      return energy > 1e-8 ? true : 'no output from an impulse';
    });
  }

  check('output is finite and bounded (|x| ≤ 4)', () => {
    const h = make();
    const evs: DeviceEvent[] = def.role === 'instrument' ? [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ t: i * 7, kind: 'on' as const, note: note + i, vel: 1 })) : [];
    for (let b = 0; b < 40; b++) {
      const noise = def.role === 'effect' ? Float32Array.from({ length: B * 2 }, (_, i) => Math.sin(i * 0.37) * 0.9) : undefined;
      const pcm = h.render(b === 0 ? evs : [], noise);
      for (const v of pcm) if (!Number.isFinite(v) || Math.abs(v) > 4) return `sample ${v}`;
    }
    return true;
  });

  check('deterministic: same input, same bytes', () => {
    const run = () => {
      const h = make();
      const outs: number[] = [];
      for (let b = 0; b < 8; b++) {
        const evs: DeviceEvent[] = def.role === 'instrument' && b === 1 ? [{ t: h.t + 11, kind: 'on', note, vel: 0.8 }] : [];
        const x = def.role === 'effect' ? Float32Array.from({ length: B * 2 }, (_, i) => ((i * 7919) % 97) / 97 - 0.5) : undefined;
        outs.push(...h.render(evs, x));
      }
      return outs;
    };
    const a = run(); const b = run();
    return a.every((v, i) => v === b[i]) ? true : 'two fresh instances differ';
  });

  if (def.noteFx && def.noteFx.length > 0) {
    const fx = def.noteFx;
    // Every declared fx at min, default and max, each before a note-on at the same sample.
    const fxRun = () => {
      const h = make();
      const outs: number[] = [];
      const vals = (f: (typeof fx)[number]) => [f.min, f.default, f.max];
      for (let b = 0; b < 12; b++) {
        const evs: DeviceEvent[] = [];
        if (b % 2 === 0 && b < 6) {
          const k = b / 2;
          const t = h.t + 31;
          for (const f of fx) evs.push({ t, kind: 'fx', note: note + k, id: f.id, value: vals(f)[k]! });
          evs.push({ t, kind: 'on', note: note + k, vel: 0.8 });
          evs.push({ t: t + 300, kind: 'off', note: note + k });
        }
        const pcm = h.render(evs, def.role === 'effect' ? new Float32Array(B * 2) : undefined);
        for (const v of pcm) if (!Number.isFinite(v) || Math.abs(v) > 4) throw new Error(`sample ${v} with note fx`);
        outs.push(...pcm);
      }
      // An fx id the device did not declare is ignored, never a fault.
      h.render([{ t: h.t, kind: 'fx', note, id: '__undeclared__', value: 1 }, { t: h.t, kind: 'on', note, vel: 0.5 }]);
      return outs;
    };
    check('note fx are accepted (one block each, finite, bounded)', () => { fxRun(); return true; });
    check('deterministic with note fx', () => {
      const a = fxRun(); const b = fxRun();
      return a.every((v, i) => v === b[i]) ? true : 'two fresh instances differ with note fx';
    });
  }

  if (def.samples) {
    // Protocol 0.4: a sample device plays what it is loaded with, and shrugs off a zone for a sample it has not got.
    const N = B * 4;
    const load = (h: Harness, id: string, v: number) => h.send({ type: 'sample.load', id, frames: N, pcm: Float32Array.from({ length: N * 2 }, (_, i) => (v ? v * Math.sin(0.3 + (i >> 1) * 0.05) : 0)) });
    const zone = (t: number, sample: string): DeviceEvent => ({ t, kind: 'zone', note, sample, start: 0, frames: N, semis: 0, gain: 1 });
    check('a zone plays its loaded sample from the exact sample', () => {
      const h = make();
      load(h, 'sha256:' + 'a'.repeat(64), 0.5);
      h.render();
      const k = 211;
      const pcm = h.render([zone(h.t + k, 'sha256:' + 'a'.repeat(64)), { t: h.t + k, kind: 'on', note, vel: 1 }]);
      const first = firstNonZero(pcm);
      if (first === -1) return 'no sound from a loaded sample';
      return first === k ? true : `first sound at ${first}, wanted ${k}`;
    });
    check('a zone of a silent sample is silent', () => {
      const h = make();
      load(h, 'sha256:' + 'b'.repeat(64), 0);
      const outs: number[] = [];
      for (let b = 0; b < 4; b++) outs.push(...h.render(b === 0 ? [zone(5, 'sha256:' + 'b'.repeat(64)), { t: 5, kind: 'on', note, vel: 1 }] : []));
      const peak = outs.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      return peak < 1e-6 ? true : `peak ${peak.toFixed(4)}: the device did not play the sample it was given`;
    });
    check('a zone for a sample never loaded is not a fault', () => {
      const h = make();
      h.render([zone(3, 'sha256:' + 'c'.repeat(64)), { t: 3, kind: 'on', note, vel: 1 }]);
      return h.out.some((m) => m.type === 'fault') ? 'faulted' : true;
    });
  }

  if (def.sidechain) {
    // A sidechain device must behave with a sidechain, without one, and with a bad one.
    const sc = (b: number) => Float32Array.from({ length: B * 2 }, (_, i) => Math.sin((b * B + (i >> 1)) * 0.071) * 0.6 * (((b * B + (i >> 1)) >> 9) % 2 ? 1 : 0.2));
    const scRun = (withSc: boolean) => {
      const h = make();
      const outs: number[] = [];
      for (let b = 0; b < 16; b++) {
        const evs: DeviceEvent[] = b === 1 ? [{ t: h.t + 23, kind: 'on', note, vel: 0.9 }] : b === 10 ? [{ t: h.t, kind: 'off', note }] : [];
        const x = def.role === 'effect' ? sc(b + 7) : undefined;
        const pcm = h.render(evs, x, true, withSc ? sc(b) : undefined);
        for (const v of pcm) if (!Number.isFinite(v) || Math.abs(v) > 4) throw new Error(`sample ${v} with sidechain`);
        outs.push(...pcm);
      }
      return outs;
    };
    check('sidechain: finite and bounded, with and without one', () => { scRun(true); scRun(false); return true; });
    check('sidechain: deterministic', () => {
      const a = scRun(true); const b = scRun(true);
      return a.every((v, i) => v === b[i]) ? true : 'two fresh instances differ with a sidechain';
    });
    if (def.role === 'instrument') {
      check('sidechain: silent before any note, even with a sidechain', () => {
        const h = make();
        for (let b = 0; b < 4; b++) if (firstNonZero(h.render([], undefined, true, sc(b))) !== -1) return 'output without a note';
        return true;
      });
      check('sidechain: panic silences within one block', () => {
        const h = make();
        h.render([{ t: 0, kind: 'on', note, vel: 1 }], undefined, true, sc(0));
        h.render([{ t: h.t, kind: 'panic' }], undefined, true, sc(1));
        let peak = 0; for (const v of h.render([], undefined, true, sc(2))) peak = Math.max(peak, Math.abs(v));
        return peak < 1e-3 ? true : `peak ${peak.toFixed(4)} after panic`;
      });
    }
    check('sidechain: a malformed sidechain is ignored, not a fault', () => {
      const h = make();
      const r = h.send({ type: 'render', t0: h.t, frames: B, events: [], bpm: 120, playing: true, sidechain: new Float32Array(3) });
      return onlyBlock(r, !!def.reports) ? true : `got ${r.map((m) => m.type).join(',')}`;
    });
  }

  if (def.reports) {
    // Protocol 0.6: a reporting device plays a busy passage; every report it sends is well formed, belongs to
    // the render it precedes, and the same passage gives the same reports.
    const reportRun = () => {
      const h = make();
      const got: ReportMessage[] = [];
      for (let b = 0; b < 24; b++) {
        const evs: DeviceEvent[] = def.role === 'instrument' && b < 16
          ? [...[0, 1, 2, 3].map((i): DeviceEvent => ({ t: h.t + i * 97, kind: 'on', note: note + ((b * 5 + i * 7) % 48), vel: 0.2 + 0.2 * i })),
            ...(b > 0 ? [{ t: h.t + 400, kind: 'off', note: note + (((b - 1) * 5) % 48) } as DeviceEvent] : [])]
          : [];
        const x = def.role === 'effect' ? Float32Array.from({ length: B * 2 }, (_, i) => Math.sin(i * 0.05) * 0.5) : undefined;
        const t0 = h.t;
        const before = h.out.length;
        h.render(evs.sort((a, c) => a.t - c.t), x);
        for (const m of h.out.slice(before)) {
          if (m.type !== 'report') continue;
          const ok = checkReport(m);
          if (typeof ok === 'string') throw new Error(`a malformed report: ${ok}`);
          if (m.t0 !== t0 || m.frames !== B) throw new Error(`a report for t0 ${m.t0} came with the render at ${t0}`);
          if (ok.entries.length !== m.entries.length) throw new Error(`a report has ${m.entries.length - ok.entries.length} malformed entries`);
          got.push(m);
        }
      }
      return got;
    };
    check('reports: well formed, each before its own block', () => { reportRun(); return true; });
    check('reports: deterministic (same passage, same reports)', () => {
      const a = JSON.stringify(reportRun()); const b = JSON.stringify(reportRun());
      return a === b ? true : 'two fresh instances reported differently';
    });
  }

  check(`render budget (≤ ${opts.budgetMs ?? 1.5} ms/block with 8 voices)`, () => {
    const h = make();
    const evs: DeviceEvent[] = def.role === 'instrument' ? [0, 3, 7, 10, 12, 15, 19, 22].map((i) => ({ t: 0, kind: 'on' as const, note: note + i, vel: 0.9 })) : [];
    const x = def.role === 'effect' ? Float32Array.from({ length: B * 2 }, (_, i) => Math.sin(i * 0.05) * 0.5) : undefined;
    // Sidechain devices are timed with a sidechain: their heaviest path.
    const sc = def.sidechain ? Float32Array.from({ length: B * 2 }, (_, i) => Math.sin(i * 0.031) * 0.5) : undefined;
    h.render(evs, x, true, sc);
    // Best of 10 runs of 20 blocks: time stolen by other processes (a CI runner, a parallel test
    // suite) lands in some runs, a slow device is slow in all of them.
    ms = Infinity;
    for (let r = 0; r < 10; r++) {
      const t0 = performance.now();
      for (let b = 0; b < 20; b++) h.render([], x, true, sc);
      ms = Math.min(ms, (performance.now() - t0) / 20);
    }
    return ms <= (opts.budgetMs ?? 1.5) ? true : `${ms.toFixed(3)} ms/block`;
  });

  return { ok: checks.every((c) => c.ok), checks, msPerBlock: ms };
}
