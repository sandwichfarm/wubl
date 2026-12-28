import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Comparison } from './comparison.mjs';
import { Guest, configure, load } from '../device/tests/guest.mjs';
import { acid, saturate } from '../device/tests/reference.mjs';
import { score, stream, stressEvents } from './score.mjs';

const synth = load(acid.name);
const effect = load(saturate.name);
const rates = [32000, 44100, 48000, 88200, 96000, 192000];

test('Acid retains sample offsets, ties, both filters, release, stack overflow and panic', (t) => {
  for (const [rate, frames] of [[44100, 128], [48000, 512], [96000, 8192], [48000, 257]]) {
    const pair = new Comparison(synth, acid, rate, frames);
    const origin = 2 ** 32 + 15;
    const timeline = score(origin);
    let peak = 0;
    for (let t0 = origin; t0 < origin + 11200; t0 += frames) {
      const events = timeline.filter(({ t }) => t >= t0 && t < t0 + frames);
      const pcm = pair.block({ t0, frames, events, bpm: 124, offline: true });
      for (let i = 0; i < pcm.length; i++) {
        const at = t0 - origin + (i >> 1);
        if (at < 17 || at >= 10333) assert.equal(pcm[i], 0);
        peak = Math.max(peak, Math.abs(pcm[i]));
      }
    }
    assert.ok(peak > 0.1 && peak <= 1);
    t.diagnostic(JSON.stringify({ rate, frames, ...pair.close() }));
    assert.equal(pair.different, 0);
  }
});

test('Acid replays all 7,200 seeded variable blocks from #177 at six rates', (t) => {
  const random = stream();
  let total = 0;
  for (const rate of rates) {
    const pair = new Comparison(synth, acid, rate);
    let t0 = Number.MAX_SAFE_INTEGER - 100_000_000;
    for (let block = 0; block < 1200; block++) {
      const frames = 1 + Math.floor(random() * 1300);
      pair.block({ t0, frames, events: stressEvents(t0, frames, random) });
      t0 += frames;
    }
    t.diagnostic(JSON.stringify({ rate, ...pair.close() }));
    total += pair.different;
  }
  assert.equal(total, 0);
});

function saturationEvents(t0, frames, random) {
  const events = [];
  for (const p of saturate.params) {
    const value = p.min + random() * (p.max - p.min);
    const t = t0 + Math.floor(random() * frames);
    events.push({ t, kind: 'param', id: p.id, value: p.options ? Math.round(value) : value });
  }
  if (random() < 0.04) events.push({ t: t0 + 1, kind: 'panic' });
  return events.sort((a, b) => a.t - b.t);
}

test('Saturate matches the TypeScript effect on a summed bus above the output ceiling', () => {
  const pair = new Comparison(effect, saturate, 48000);
  const input = new Float32Array(1024);
  input.set([4.01, -4.25, -6.5, 8], 126);
  const wet = pair.block({ t0: 0, frames: 512, events: [], input });
  assert.ok(wet.some(x => x !== 0));
  assert.ok(wet.every(x => Math.abs(x) <= 4));
  assert.equal(pair.close().different, 0);
});

test('Saturate preserves stereo ramps, bias, filtering and nonlinear safety ceiling', (t) => {
  const random = stream();
  let total = 0;
  for (const rate of rates) {
    const pair = new Comparison(effect, saturate, rate);
    pair.signal({ type: 'state.set', state: { params: { type: 2, drive: 12, tone: 100, out: 12 } } });
    let t0 = 0;
    for (let block = 0; block < 140; block++) {
      const frames = 2 + Math.floor(random() * 1300);
      const events = block === 0 ? [] : saturationEvents(t0, frames, random);
      const input = Float32Array.from({ length: 2 * frames }, () => (random() - 0.5) * 8);
      pair.block({ t0, frames, events, input });
      t0 += frames;
    }
    t.diagnostic(JSON.stringify({ rate, ...pair.close() }));
    total += pair.different;
  }
  assert.equal(total, 0);
});

test('scalar tempo preserves PCM and state between eventful blocks and across finite bus peaks', () => {
  const live = [new Guest(synth), new Guest(effect)];
  const full = [new Guest(synth), new Guest(effect)];
  const note = { t: 17, kind: 'on', note: 49, vel: 0.85 };
  for (const guest of [...live, ...full]) guest.signal(configure());
  for (let block = 0; block < 24; ++block) {
    const t0 = 512 * block;
    const bpm = block % 2 ? 120 : 123.75;
    const events = block === 0 ? [note] : block === 14 ? [{ kind: 'off', note: 49, t: t0 + 29 }] : [];
    const work = { t0, frames: 512, bpm, playing: true, events };
    const generated = events.length ? live[0].render(work) : live[0].live({ t0, bpm });
    assert.deepEqual(generated, full[0].render(work));
    if (block === 10) generated.set([4.25, -6.5, 8, -8], 126);
    const input = block === 12 ? undefined : generated;
    const insert = live[1].live({ t0, bpm, input });
    assert.deepEqual(insert, full[1].render({ ...work, events: [], input }));
  }
  for (const [i, guest] of live.entries()) {
    const get = { type: 'state.get', id: 'after-live' };
    assert.deepEqual(guest.signal(get), full[i].signal(get));
    guest.close();
    full[i].close();
  }
});
