import { expect, it, vi } from 'vitest';
import { MAX_REPORT_ENTRIES, type DeviceToShell } from '@wubl/protocol';
import { ReportCollector } from '../src/acoustic/report.ts';
import { createDeviceCore, type DeviceDefinition } from '../src/core.ts';

it('sends fresh zeroed f32 blocks, retains earlier blocks, and falls back to f32 for unknown encodings', () => {
  const sent: DeviceToShell[] = [];
  const def: DeviceDefinition = {
    name: 'ownership', role: 'instrument', params: [], pages: [],
    create: () => ({ render(out, off) { out[off * 2] = 0.75; } }),
  };
  const core = createDeviceCore(def, (m) => sent.push(m));
  core.handle({ type: 'configure', sampleRate: 48000, blockFrames: 4, encoding: 'unknown' });
  core.handle({ type: 'render', t0: 0, frames: 4, events: [], bpm: 120, playing: true });
  core.handle({ type: 'render', t0: 4, frames: 2, events: [], bpm: 120, playing: true });

  const blocks = sent.filter((m) => m.type === 'block');
  expect(blocks).toHaveLength(2);
  const first = blocks[0]!.pcm as Float32Array;
  const second = blocks[1]!.pcm as Float32Array;
  expect(first).toBeInstanceOf(Float32Array);
  expect(second).toBeInstanceOf(Float32Array);
  expect(first).not.toBe(second);
  expect(Array.from(first)).toEqual([0.75, 0, 0, 0, 0, 0, 0, 0]);
  expect(Array.from(second)).toEqual([0.75, 0, 0, 0]);
  expect(blocks.map((m) => m.frames)).toEqual([4, 2]);
});

it('reuses zeroed scratch only for synchronous frame clones and replaces detached storage', () => {
  const rendered: Float32Array[] = [];
  const snapshots: Float32Array[] = [];
  const core = createDeviceCore({
    name:'frame', role:'instrument', params:[], pages:[],
    create: () => ({ render(out) {
      expect(out.every(x => x === 0)).toBe(true);
      rendered.push(out);
      out[0] = rendered.length / 8;
    } }),
  }, m => {
    if (m.type !== 'block') return;
    const pcm = m.pcm as Float32Array<ArrayBuffer>;
    snapshots.push(structuredClone(pcm, { transfer:snapshots.length === 1 ? [pcm.buffer] : [] }));
  }, () => 0, 'cloned-on-send');
  core.handle({ type:'configure', sampleRate:48000, blockFrames:4, encoding:'f32' });
  for (const t0 of [0,4,8,12]) {
    core.handle({ type:'render', t0, frames:t0 === 12 ? 2 : 4, events:[], bpm:120, playing:true });
  }
  expect(rendered[1]).toBe(rendered[0]);
  expect(rendered[2]).not.toBe(rendered[1]);
  expect(snapshots.map(p => [p.length, p[0]])).toEqual([[8,0.125],[8,0.25],[8,0.375],[4,0.5]]);
});

it('separates caller destinations from incoming messages and retires the renderer on reconfiguration failure', () => {
  const sent: DeviceToShell[] = [];
  const dispose = vi.fn();
  const clock = vi.fn(() => 29.5);
  const core = createDeviceCore({
    name: 'control', params: [], pages: [], role: 'instrument',
    create({ sampleRate }) {
      if (sampleRate === 96000) throw new Error('device unavailable');
      return { render(out) { out[1] = 0.75; }, dispose };
    },
  }, msg => sent.push(msg), clock);
  const destination = new Float32Array(8);
  const request = { type: 'render' as const, t0: 0, frames: 4, events: [], bpm: 120, playing: true, destination };
  core.handle({ type: 'configure', encoding: 'i16b64' });
  expect(() => core.renderInto(request)).toThrow(/requires f32/);
  core.handle(request);
  expect(destination[1]).toBe(0);
  core.handle({ type: 'configure', encoding: 'f32' });
  core.handle(request);
  expect(destination[1]).toBe(0);
  expect(clock).toHaveBeenCalledTimes(4);
  expect(core.renderInto(request)).toBeUndefined();
  expect(clock).toHaveBeenCalledTimes(4);
  expect(destination[1]).toBe(0.75);
  core.handle({ type: 'configure', sampleRate: 96000 });
  expect(sent.at(-1)).toEqual({ type: 'fault', message: 'device unavailable' });
  expect(() => core.renderInto(request)).toThrow(/no block/);
  core.dispose();
  expect(dispose).toHaveBeenCalledTimes(2);
});

it('rejects malformed legacy intervals before allocation and limits reports after the final sample', () => {
  const sent: DeviceToShell[] = [];
  const reports = new ReportCollector('tail', MAX_REPORT_ENTRIES + 1);
  const render = vi.fn();
  const core = createDeviceCore({
    name: 'tail', params: [], pages: [], role: 'effect', sidechain: true, reports: true,
    create: () => ({ reports, render, panic() {
      for (let i = 0; i < MAX_REPORT_ENTRIES + 2; i++) reports.limited(String(i));
    } }),
  }, m => sent.push(m));
  core.handle({ type: 'configure', encoding: 'f32' });
  for (const [t0, frames] of [[0.5, 1], [1, 0.5], [2, 0], [3, 8193]]) core.handle({ type: 'render', t0, frames });
  expect(sent).toEqual([{ type: 'ready' }]);
  expect(render).not.toHaveBeenCalled();
  core.renderInto({ type: 'render', t0: 0, frames: 4, events: [{ kind: 'panic', t: 4 }], bpm: 120,
    playing: true, destination: new Float32Array(8) });
  expect(render).toHaveBeenCalledExactlyOnceWith(expect.any(Float32Array), 0, 4,
    expect.objectContaining({ input: null, sidechain: null }));
  const report = sent.at(-1);
  if (report?.type !== 'report') throw new Error('Missing final report');
  expect(report.entries).toHaveLength(MAX_REPORT_ENTRIES);
  expect(report.entries[0]).toMatchObject({ detail: '2', frame: 4 });
  expect(report.dropped).toBe(2);
  expect(reports.size).toBe(0);
});

it('disposes a partially configured processor once and never exposes it to state or audio requests', () => {
  const sent: DeviceToShell[] = [];
  const dispose = vi.fn();
  const getState = vi.fn(() => 'partial');
  const render = vi.fn();
  const core = createDeviceCore({
    name: 'failure', role: 'instrument', pages: [],
    params: [{ id: 'value', name: 'Value', min: 0, max: 1, default: 0 }],
    create: () => ({ getState, render, dispose, param() { throw new Error('parameter rejected'); } }),
  }, m => sent.push(m));
  core.handle({ type: 'configure', encoding: 'f32' });
  expect(dispose).toHaveBeenCalledOnce();
  core.handle({ type: 'render', t0: 0, frames: 4, events: [], playing: true, bpm: 120 });
  core.handle({ type: 'state.get', id: 'old' });
  expect(sent).toEqual([
    { type: 'fault', message: 'parameter rejected' },
    { type: 'state', id: 'old', state: { params: { value: 0 }, device: null } },
  ]);
  expect(render).not.toHaveBeenCalled();
  expect(getState).not.toHaveBeenCalled();
  core.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});
