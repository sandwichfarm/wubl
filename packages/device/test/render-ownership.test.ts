import { expect, it } from 'vitest';
import type { DeviceToShell } from '@wubl/protocol';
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
