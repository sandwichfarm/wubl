import { expect, it } from 'vitest';
import { BusGraph, Layout } from '../src/generated/routing.js';
import { MASTER_RING, RINGS } from '../src/mix.ts';
import { emptyProject } from '../src/project.ts';
import { MixGraph, NO_LATENCY, outputChoices } from '../src/routing.ts';
import { sidechainChoices } from '../src/sidechain.ts';

it('ignores a stale generation between setup and scheduling at the same sample clock', () => {
  const layout = new Layout([-1], [0], [], [], true);
  const graph = new BusGraph();
  const t0 = 2 ** 35;
  try {
    const prior = graph.begin(t0, 1, [0], layout);
    const current = graph.begin(t0, 1, [0], layout);
    graph.align(prior, [101], [1], []);
    expect(graph.schedule(prior, [1, 1], [], [], [])).toBeUndefined();
    expect(graph.fail(prior, 0)).toBeUndefined();
    expect(graph.failures(1)).toHaveLength(0);
    expect(graph.wants(0, t0)).toBe(true);
    // A malformed output in a cloned layout cannot feed the master.
    expect(graph.schedule(current, [1, 1], [], [], [])).toEqual(new Float32Array(2));
    expect(graph.bus()).toBe(MASTER_RING);
    expect(graph.done(0, t0, null)).toBeUndefined();
    expect(graph.done(0, t0, null)).toBeUndefined();
    expect(graph.done(MASTER_RING, t0, null)).toBeUndefined();
    expect(graph.done(MASTER_RING, t0, null)).toBeUndefined();
    expect(graph.size()).toBe(0);
  } finally {
    graph.free();
    layout.free();
  }
});

it('treats a failed input as silence and continues the direct path after a delay change', () => {
  const layout = new Layout([MASTER_RING], [0], [], [], true);
  const graph = new BusGraph();
  try {
    const id = graph.begin(0, 2, [0], layout);
    expect(graph.schedule(id, [1, 1], [], [], [])).toBeUndefined();
    expect(graph.done(0, 0, null)).toEqual(new Float32Array(4));
    expect(graph.done(MASTER_RING, 0, null)).toBeUndefined();
  } finally {
    graph.free();
    layout.free();
  }
  const direct = new MixGraph({ start() { throw Error('unexpected bus'); } });
  const latency = { ...NO_LATENCY, any: true, out: new Int32Array(RINGS).fill(2) };
  const block = new Float32Array([1, 2, 3, 4]);
  expect(direct.delayDirect(0, 0, block, 2, latency)).toEqual(new Float32Array(4));
  latency.out[0] = 1;
  expect([...direct.delayDirect(0, 2, block, 2, latency)]).toEqual([0, 0, 1, 2]);
});

it('handles a picker still pointing at a removed track', () => {
  const p = emptyProject();
  expect(outputChoices(p, 31)).toEqual([]);
  expect(sidechainChoices(p, 31)).toEqual(p.tracks.map(() => true));
});
