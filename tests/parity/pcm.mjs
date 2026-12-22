import assert from 'node:assert/strict';
import { score } from './song.mjs';

// Independent, exactly representable stereo channels. Include values beyond
// full scale, a one-LSB transition and negative zero. Use a subview on purpose.
function samples(frames, seed = 0) {
  const buffer = new Float32Array(frames * 2 + 5);
  const pcm = buffer.subarray(2, 2 + frames * 2);
  for (let i = 0; i < pcm.length; i++) pcm[i] = ((i * 19 + seed) % 257 - 128) / 128;
  pcm.set([-1.125, 1.125, -1, 1, -0, 0, -1 / 32_768, 1 / 32_768]);
  return pcm;
}

export function* wireRows(e) {
  for (const frames of [31, 128, 512, 2_048]) {
    const pcm = samples(frames);
    for (const encoding of ['f32', 'i16b64']) {
      const payload = e.encodePcm(pcm, encoding);
      const decoded = e.decodePcm(structuredClone(payload), frames);
      const checked = e.checkedBlock(decoded, frames);
      assert.ok(checked);
      assert.equal(e.decodePcm(payload, frames + 1), null);
      yield { encoding, payload, decoded, checked, owns: checked === decoded, copied: pcm !== payload };
    }
    const retained = e.checkedBlock(pcm, frames);
    pcm[0] = NaN;
    assert.equal(e.checkedBlock(pcm, frames), null);
    assert.equal(retained[0], -1.125);
    yield retained;
  }
}

export function* sampleRows(e, rate) {
  const pcm = samples(8_427);
  pcm.fill(0, 0, 2_560);
  pcm.fill(0, 4_997, 11_597);
  const mono = e.toMono(pcm);
  yield { mono, transients: e.transientSlices(mono, 4, 0.02, rate) };
  yield e.resample(pcm, 48_000, rate);
  for (const ratio of [0.83, 1, 1.75]) yield e.stretch(pcm, ratio, rate);
  const info = { INAM: 'Echo', ICOP: 'Été – 東京', odd: 'ignored', IART: '' };
  for (const format of ['f32', 's16']) yield e.encodeWav(pcm, rate, format, info);
  yield e.encodeWav(new Float32Array(rate * 2), rate);
}

export function* stripRows(e, rate) {
  const dsp = new e.StripDsp(rate);
  let t0 = 0;
  for (const n of [31, 128, 511, 512, 1_024]) {
    const dry = samples(n);
    const wet = samples(n, 17);
    for (const mode of [undefined, 'mid', 'side']) {
      yield e.slotInput(dry, n, mode);
      for (const mix of [0, 0.6, 1]) yield e.slotOutput(wet, dry, n, mode, mix);
    }
    const dst = new Float32Array(n * 2 + 8);
    const peak = e.mixInto(dst, 2, dry, 1, n - 2, 0.312, -0.722);
    const ramp = e.mixRamp(dst, 0, wet, 2, n - 2, 0.35, 0.6, -0.42, 0.125);
    yield { dst, peak, ramp, out: e.peakOf(dst, 2, n, 0.67, 1) };
    yield dsp.process(dry, t0, n, { width: 1.25, lpf: 8_100, hpf: 85 });
    t0 += n;
  }
}

export function* graphRows(e) {
  const p = score(e);
  const plan = e.mixPlan(p);
  const latency = e.mixLatency(p, chain => 17 * (chain % 4));
  const initial = e.projectGains(p);
  const target = e.projectGains(p, new Map([
    [e.mixAutoKey('lead', 'send:ret-b'), -3],
    [e.mixAutoKey('chops', 'pan'), -0.7],
    [e.mixAutoKey('keys', 'volume'), -12],
  ]));
  yield { plan, latency, initial, target, sidechains: e.resolveSidechains(p) };
  const buses = [];
  const graph = new e.MixGraph({
    start(chain, frame, pcm) {
      buses.push({ chain, frame, pcm });
      graph.done(chain, frame, pcm);
    },
  });
  const frames = 128;
  for (const t0 of [0, 128, 256, 384, 640]) {
    graph.open(t0, frames, [0, 1, 2], plan, initial, target, latency);
    const first = samples(frames, t0).slice();
    graph.done(1, t0, first, true);
    structuredClone(first, { transfer: [first.buffer] });
    graph.done(1, t0, null);
    if (t0 === 256) graph.failTrack(0);
    else graph.done(0, t0, samples(frames, 31));
    graph.done(2, t0, samples(frames, 43));
    assert.equal(graph.size, 0);
    assert.equal(buses.filter(b => b.chain === e.MASTER_RING).length, 1);
    yield buses.splice(0);
  }
}

export function* captureRows(e) {
  const fifo = new e.LiveFifo(4 * 512, 16 * 512);
  const retained = [];
  for (const [i, frames] of [1_000, 1_048, 512, 287, 72, 32, 0, 12_345, 8_000, 0].entries()) {
    if (frames) fifo.push(samples(frames, i * 7));
    const t0 = 2 ** 32 + 512 * i;
    const pcm = fifo.take(t0, 512);
    assert.equal(pcm, fifo.take(t0, 512), 'A shared sidechain must read a block only once');
    retained.push(pcm);
    yield { pcm, frames: fifo.frames, misses: fifo.underflows, overflow: fifo.overflows };
  }
  fifo.clear();
  yield { retained, frames: fifo.frames, empty: fifo.take(0, 512) };
}

export function* sidechainRows(e) {
  const p = score(e);
  for (const from of ['keys', 'chops', 'lead', 'missing', 'live']) {
    p.tracks[0].instrument.sidechain = from;
    yield { sources: e.resolveSidechains(p), choices: p.tracks.map((_, i) => e.sidechainChoices(p, i)) };
  }
  const bus = new e.SidechainRouter();
  const deliveries = [];
  const frame = 2 ** 32 + 128;
  const input = samples(128);
  for (const [i, track] of [2, 0, 2, 1, 2, 0].entries()) {
    const t0 = frame + (i > 2 ? 128 : 0);
    bus.wait(track, t0, block => {
      assert.ok(block === null || block === input);
      deliveries.push({ i, t0, track, block, waiting: bus.wants(track, t0), pending: bus.pending });
    });
  }
  for (const act of [
    () => bus.deliver(2, frame, input), () => bus.deliver(2, frame, null), () => bus.failBefore(frame + 128),
    () => bus.failTrack(0), () => bus.failAll(),
  ]) {
    act();
    yield { pending: bus.pending, deliveries: deliveries.splice(0) };
  }
  assert.equal(bus.pending, 0);
}
