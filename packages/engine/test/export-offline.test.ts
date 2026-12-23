import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { OfflineTap, StemMixer } from '../src/generated/engine.js';
import { MASTER_RING, RINGS } from '../src/mix.ts';
import { freezeChain, OfflineRender, renderBase, trimSilence } from '../src/offline-render.ts';
import { encodeWav } from '../src/wav.ts';

const base = renderBase(2 ** 41 + 123);
const rings = [0, 3, 7, 64, MASTER_RING];
const direct = Uint8Array.from({ length: RINGS }, (_, k) => [0, 7, MASTER_RING].includes(k) ? 1 : 0);
const gains = Float32Array.from({ length: RINGS * 2 }, (_, i) => i >= MASTER_RING * 2 ? 1 : (i % 11 + 2) / 13);
const outs = [
  { only: null }, { only: new Set([7, 3, 0, MASTER_RING]) },
  { only: new Set([3]), tap: 'post-fader' }, { only: new Set([0, 64]), tap: 'post-fx' },
  { only: null, tap: 'post-fader' }, { only: new Set<number>() },
] as const;
const plan = {
  base, expected: new Set(rings), master: 0.67893123, direct, gains, outs,
  bodyFrames: 1024, tailSeconds: 16.5 / 48000,
};

function channel(ring: number, block: number, raw: boolean) {
  return Float32Array.from({ length: 1027 }, (_, i) =>
    (((i + 37) * (ring + 3) + block * 25 + (raw ? 217 : 0)) % 499 - 220) / 229,
  ).subarray(2, 1026);
}

function request(render: OfflineRender, block: number) {
  const snapshot = (scale: number) => ({ rings: Float32Array.from(gains, v => v * scale), sends: new Float32Array() });
  render.gains.set(base + block * 512, [snapshot((block + 1) / 2), snapshot((block + 2) / 3)]);
}

// PCM and whole-file fingerprints from Studio's original sorted mixer and
// dithered encoder at 7023da4. These include the final partial stereo block.
const fingerprints = [
  ['025693fd7a427733908736e3ec3c6f9dcd72a7f48105e703a1889541a3f7484c', '97b7c7ce49b78b12cffc57f76eb08cbe8eac25cd66e552d17b4bcc7c35f65ec9'],
  ['afde36941aa2b47f7607b62fb62bfe32e5593c9ee3000c2a424c5e0e65552694', '1c600c23061ccca3b3f99965a68315b1ee59c9c10f594c93d738b96a2bdc0ee0'],
  ['7662612c633f927347dcf5b3865895c50c735bfac5fd1a5da47d3e207f44c303', '797818f98c61eb1293624fb929857f941a9e1aef3fa42c7a7a6b58a02553f4bd'],
  ['9bd677ffef58e3ade5eaadc37871a4c078c24c2beedac058620ae211a194cf2e', 'eb86478d6d72b20e6b29f7010f7d770edb945dd337d5c44238fde02b8803c0db'],
  ['196f6a1435929220e885be84910f118a6b674f6a5c75c6b92084457c2dbb05e1', '9efdce8e36d369707b00898158352e55aacd2ba6c293f149990ccc0b3141e692'],
  ['15ac6aff90154c65cf4d4f71cc7c70bc0f8f4b235a329965e51e95869bd3c588', 'b9a392c96c0a2c4253811c3b4b80e1a7ae3e5d02cea0f8b074234f08252c07e5'],
];
const hash = (bytes: Uint8Array | Float32Array) => createHash('sha256').update(bytes).digest('hex');

describe('offline replies and stem parity', () => {
  it.each([rings, rings.toReversed(), [7, 0, 64, MASTER_RING, 3]])('mixes from ring %i in canonical order', (...order) => {
    const render = new OfflineRender(0, 5000, 1000);
    expect(render.prepare(plan)).toBe(3);
    for (const block of [0, 1, 2]) request(render, block);
    expect(render.draining()).toBe(true);
    for (const ring of order) {
      for (const block of [1, 2, 0]) {
        const strip = channel(ring, block, false);
        const raw = channel(ring, block, true);
        const at = base + block * 512;
        render.accept(41, at, strip, raw);
        render.accept(ring, at + 1, strip, raw);
        render.accept(ring, at, strip, raw);
        render.accept(ring, at, raw, strip);
      }
    }
    expect(render.draining()).toBe(false);
    expect(render.rendered).toBe(1041);
    expect(render.lastBlock).toBe(2);
    expect(render.partialBlocks()).toEqual([]);
    const outputs = render.finish();
    render.dispose();
    expect(outputs.map(pcm => [hash(pcm), hash(encodeWav(pcm, 48000))])).toEqual(fingerprints);
  });

  it('mixes known direct strips even when a compact gain table omits a ring', () => {
    const mixer = new StemMixer([0, 1], [1, 1], [0.5, 0.25], 1);
    try {
      mixer.add_output(null, OfflineTap.Master);
      const strip = [new Float32Array(1024).fill(0.5), new Float32Array(1024).fill(1)];
      const result = new Float32Array(1024);
      mixer.mix_block(strip, strip, [], [result], 0);
      expect(result.every((v, i) => v === (i % 2 ? 0.125 : 0.25))).toBe(true);
    } finally {
      mixer.free();
    }
  });

  it('retains the first unanswered request even when its entire row is missing', () => {
    const render = new OfflineRender(0, 5000, 1000);
    render.prepare(plan);
    request(render, 0);
    request(render, 1);
    render.accept(0, base + 512, channel(0, 1, false), channel(0, 1, true));
    expect(render.partialBlocks()).toEqual([0]);
    expect(render.lastBlock).toBe(-1);
    expect(render.backpressure(32)).toBe(false);
    expect(render.backpressure(33)).toBe(true);
    render.progress(30);
    expect(render.blocks).toBe(1);
    render.dispose();
    expect(render.gains.size).toBe(0);
  });

  it('yields to one frame before seven frozen tracks consume its FLOW capacity', () => {
    const render = new OfflineRender(0, 5000, 1000);
    const tracks = Array.from({ length: 8 }, (_, ring) => ring);
    const silence = new Float32Array(1024);
    const blocks = render.prepare({
      ...plan, bodyFrames: 512 * 257, tailSeconds: 0, expected: new Set(tracks), outs: [{ only: null }],
    });
    const frozen = tracks.slice(0, -1);
    try {
      let sent = 0;
      while (sent < blocks && !render.backpressure(sent)) {
        request(render, sent);
        for (const ring of frozen) render.accept(ring, base + 512 * sent, silence);
        sent++;
      }
      expect(sent).toBe(33);
      // One out-of-order completion frees one position, even though the
      // oldest request is still in flight. A duplicate cannot free a second.
      render.accept(7, base + 512, silence);
      render.accept(7, base + 512, silence);
      expect(render.backpressure(sent)).toBe(false);
      request(render, sent);
      expect(render.backpressure(sent + 1)).toBe(true);
      expect(render.partialBlocks()).toEqual([0]);
    } finally { render.dispose(); }
  });

  it('uses the strip when an unprocessed block has no separate raw view', () => {
    const render = new OfflineRender(0, 5000, 1000);
    render.prepare({ ...plan, bodyFrames: 512, tailSeconds: 0, expected: new Set([0]), outs: [{ only: new Set([0]), tap: 'post-fx' }] });
    request(render, 0);
    const input = channel(0, 0, true);
    render.accept(0, base, input);
    expect(render.finish()[0]).toEqual(input);
    render.dispose();
  });

  it('does not wait for rings in an empty render', () => {
    const render = new OfflineRender(0, 5000, 1000);
    render.prepare({ ...plan, expected: new Set() });
    request(render, 0);
    expect(render.partialBlocks()).toEqual([]);
    expect(render.draining()).toBe(false);
    expect(render.finish().every(out => out.length === 2082 && !out.some(Boolean))).toBe(true);
    render.dispose();
  });

  it('terminates a cyclic freeze dependency list without repeating a source', () => {
    const sources = Int32Array.of(2, 0, 3, 2);
    expect([...freezeChain(sources, 1)]).toEqual([1, 0, 2, 3]);
    expect([...freezeChain(sources, 3)]).toEqual([3, 2]);
  });

  it('scans across silent chunks without trimming the body or a right-channel release', () => {
    const pcm = new Float32Array(2 * 100000);
    pcm[2 * 30000 + 1] = -0.5;
    expect(trimSilence(pcm, 0).length).toBe(2 * (30001 + 256));
    expect(trimSilence(pcm, 50000).length).toBe(2 * 50000);
    pcm.fill(0);
    expect(trimSilence(pcm, 0).length).toBe(512);
  });
});

it('reads each shared gain snapshot afresh and keeps direct, selected and raw levels separate', () => {
  const renderer = new OfflineRender(0, 5000, 1000);
  const selected = new Set([0]);
  const levels = new Float32Array(RINGS * 2).fill(1);
  levels.set([0.5, 0.25]);
  const outputs = [
    { only: null }, { only: selected }, { only: selected, tap: 'post-fader' },
    { only: selected, tap: 'post-fx' }, { only: new Set([3]), tap: 'post-fader' },
  ] as const;
  renderer.prepare({
    base, bodyFrames: 1536, tailSeconds: 0, expected: new Set([0, 1]),
    direct: Uint8Array.of(1, 0), gains: levels, master: 0.5, outs: outputs,
  });

  const live = levels.slice();
  const start = { rings: live, sends: new Float32Array() };
  const strip = new Float32Array(1024).fill(1);
  const raw = new Float32Array(1024).fill(0.125);
  for (const [i, pair] of [[0.25, 0.5], [1, 0.75], [1, 0.75]].entries()) {
    live.set(pair);
    const end = i === 2 ? { ...start, rings: levels } : start;
    const frame = base + i * 512;
    renderer.gains.set(frame, [start, end]);
    renderer.accept(1, frame, strip);
    renderer.accept(0, frame, strip, raw);
  }
  const [mix, stem, fader, effect, absent] = renderer.finish();
  renderer.dispose();
  const expected = (i: number) => {
    const frame = i >> 1;
    if (frame < 512) return i % 2 ? 0.5 : 0.25;
    const fraction = Math.max(0, frame - 1024) / 1024;
    return (i % 2 ? 0.75 : 1) - fraction;
  };
  expect(mix?.every((v, i) => v === (i % 2 ? 0.125 : 0.25))).toBe(true);
  expect(stem?.every((v, i) => v === expected(i) * 0.5)).toBe(true);
  expect(fader?.every((v, i) => v === expected(i))).toBe(true);
  expect(effect?.every(v => v === 0.125)).toBe(true);
  expect(absent?.every(v => v === 0)).toBe(true);
});
