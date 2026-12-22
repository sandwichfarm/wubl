import { afterEach, expect, it, vi } from 'vitest';
import { RINGS } from '@wubl/engine/mix';

import { BLOCK, module, Q, setup } from './processor.ts';
import { replay } from './trace.ts';

afterEach(() => vi.unstubAllGlobals());

it('replays the 7023da4 worklet byte for byte through a full ring wrap', async () => {
  // Captured separately on the original AudioWorklet. The first digest covers
  // both channels, the second every ordered message, including listen PCM.
  expect(replay(await setup())).toEqual([
    '893033ee8386c822823077dd162728744ff006a3d2cf0f74d45e8c62e55ffc08',
    'd8ec99f7568f31aa76438714f210ee10f4c47c7bb04ddd7fd55e72b9d2ac7495',
  ]);
});

it('accepts a cloned module or its bytes, initializes synchronously and cannot call out during rendering', async () => {
  expect(WebAssembly.Module.imports(module)).toEqual([]);
  for (const kind of ['module', 'bytes'] as const) {
    const { replies, mixer, pcm, expectBlock } = await setup(kind);
    expect(replies).toEqual([{ t: 'ready', engine: 'rust', version: 1 }]);
    expect(mixer.process([], [])).toBe(true);
    expect(mixer.process([], [[new Float32Array(Q)]])).toBe(true);
    pcm(0, 0.125);
    expectBlock(0, 0.125);
  }
  await expect(setup('module', 0)).rejects.toThrow('Incompatible audio mixer');
});

it('retains the f64 product through the addition and meters unbounded channels before clipping', async () => {
  const { send, pcm, render, replies } = await setup();
  send({ t: 'gains', gains: new Float32Array([1, 21, 0.1, -0.5]), master: 1 });
  pcm(0, 0.1);
  send({ t: 'blk', track: 1, t0: 0, data: new Float32Array(2 * BLOCK).fill(0.3) });
  const [left, right] = render(0, 2 * BLOCK);
  expect(left[0]).toBe(0.1300000101327896);
  expect(right[0]).toBe(1);
  const meters = replies.find(event => event.t === 'meters')!;
  const firstRing = Math.fround(Math.fround(0.1) * 21);
  expect(meters.master[1]).toBe(Math.fround(firstRing - Math.fround(0.3) * 0.5));
  expect(meters.peaks[0]).toBe(firstRing);
  expect(meters.peaks[1]).toBe(Math.fround(0.3) * 0.5);
});

it('rejects malformed, unauthorized and late writes without exposing controls on the worker port', async () => {
  const { worker, send, replies, expectBlock, workerBlock } = await setup();
  const valid = { t: 'blk', token: 4, track: 0, t0: 0, data: new Float32Array(BLOCK * 2).fill(-0.25) };
  send({ t: 'pcmOpen', track: 0, token: 4 });
  worker.receive({ t: 'flush' });
  worker.receive({ ...valid, t0: 0.5 });
  worker.receive({ ...valid, data: valid.data.subarray(1) });
  worker.receive({ ...valid, data: valid.data.buffer });
  worker.receive({ ...valid, track: 1 });
  worker.receive({ ...valid, token: '4' });
  worker.receive({ ...valid, token: 0 });
  worker.receive({ ...valid, t0: 65536 });
  expectBlock(0, 0);
  workerBlock(4, BLOCK, 0.5);
  expectBlock(BLOCK, 0.5);
  worker.receive(valid);
  expect(worker.posted).toEqual([]);
  expect(replies.filter(message => message.t === 'pcmReady')).toHaveLength(1);
});

it('honours full-width absolute frames, short writes crossing a wrap and late flush reuse', async () => {
  const { send, render, pcm } = await setup();
  const at = 2 ** 40 + 65536;
  vi.stubGlobal('currentFrame', at - BLOCK);
  pcm(at - BLOCK, 0.125);
  send({ t: 'flush' });
  send({ t: 'blk', track: 0, t0: at - 24, data: new Float32Array(2 * 37).fill(0.375) });
  const [left] = render(at - Q, 2 * Q);
  expect(left.slice(0, Q - 24).every(n => n === 0)).toBe(true);
  expect(left.slice(Q - 24, Q + 13).every(n => n === 0.375)).toBe(true);
  expect(left.slice(Q + 13).every(n => n === 0)).toBe(true);
});

async function partition(sizes: readonly number[]) {
  const { send, pcm, render, replies } = await setup();
  send({ t: 'tracks', n: 1 });
  send({ t: 'expectTracks', mask: [1] });
  send({ t: 'gains', gains: new Float32Array([0.3, 0.2]), master: 0.6666 });
  send({ t: 'listen', id: 8, track: null, frame: 0, blocks: 8, tailFrames: 19 });
  send({ t: 'quiet', until: Number.MAX_SAFE_INTEGER });
  send({ t: 'quiet', until: BLOCK, reset: true });
  send({ t: 'click', at: 121, accent: true });
  send({ t: 'click', at: 121, accent: false });
  pcm(0, 0.625);
  pcm(3 * BLOCK, 0.5);
  const output = new Float32Array(4096);
  let frame = 0;
  for (const n of sizes) {
    output.set(render(frame, n)[0], frame);
    frame += n;
  }
  return { output, replies };
}

it('keeps clocks, meters and captures independent of the output quantum size', async () => {
  const regular = await partition(new Array(32).fill(Q));
  expect(await partition([4096])).toEqual(regular);
  expect(await partition([13, 203, 719, 3156, 5])).toEqual(regular);
  expect(regular.replies.findLast(event => event.t === 'meters')?.starved).toEqual([24]);
});

it('keeps independent clock and listen boundaries for a nonzero starting frame', async () => {
  const { send, render, replies } = await setup();
  vi.stubGlobal('currentFrame', 1);
  send({ t: 'listen', track: 0, id: 2, frame: 0, blocks: 15 });
  render(1, 4096);
  render(4097, 4096);
  const clocks = replies.filter(event => event.t === 'clock');
  const listened = replies.filter(event => event.t === 'listen');
  expect(clocks.map(event => event.frame)).toEqual(Array.from({ length: 16 }, (_, i) => (i + 1) * BLOCK + 1));
  expect(listened.map(event => event.frame)).toEqual(Array.from({ length: 15 }, (_, i) => (i + 1) * BLOCK));
});

it('cancels the listening window for a negative track without selecting the master', async () => {
  const { send, render, pcm, replies } = await setup();
  pcm(0, 0.125);
  send({ t: 'listen', track: null, id: 1, frame: 0, blocks: 1 });
  send({ t: 'listen', track: -1, id: 2, frame: 0, blocks: 1 });
  expect(render(0, BLOCK)[0][0]).toBe(0.125);
  expect(replies.filter(event => event.t === 'listen')).toEqual([]);
});

it('isolates every module instance and keeps the existing last ring audible', async () => {
  const a = await setup(), b = await setup();
  const t = RINGS - 1;
  a.send({ t: 'blk', track: t, t0: 0, data: new Float32Array(2 * BLOCK).fill(0.5) });
  b.expectBlock(0, 0);
  a.expectBlock(0, 0.5);
  expect(() => a.render(BLOCK, 4097)).toThrow('Unsupported audio quantum');
});

it('accepts a short repair without replaying revoked, malformed or late PCM', async () => {
  const { send, workerBlock, render, pcm } = await setup();
  send({ t: 'gains', gains: new Float32Array(2 * RINGS + 2).fill(1), master: 0.5 });
  send({ t: 'pcmOpen', track: 0, token: 4, t0: 0 });
  workerBlock(4, 0, 0.75);
  send({ t: 'pcmClose', track: 0, token: 4 });
  const part = { t: 'blk', t0: 0, track: 0, data: new Float32Array(32 * 2).fill(-0.5) };
  send(part);
  send({ ...part, t0: -1 });
  send({ ...part, t0: 0.5 });
  send({ ...part, data: part.data.subarray(1) });
  const [left] = render(0, BLOCK);
  expect(left.slice(0, 32).every(n => n === -0.25)).toBe(true);
  expect(left.slice(32).every(n => n === 0)).toBe(true);
  vi.stubGlobal('currentFrame', BLOCK);
  pcm(0, 0.75);
  send(part);
  expect(render(BLOCK)[0].every(n => n === 0)).toBe(true);
});
