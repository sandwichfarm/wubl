import { describe, expect, it } from 'vitest';
import { B, SR, checkDevice, harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

/** Rising zero crossings of the left channel: a cheap pitch estimate per block. */
const crossings = (pcm: Float32Array) => { let n = 0; for (let i = 2; i < pcm.length; i += 2) if (pcm[i - 2]! < 0 && pcm[i]! >= 0) n++; return n; };
const rms = (blocks: Float32Array[]) => { let s = 0, n = 0; for (const b of blocks) for (const v of b) { s += v * v; n++; } return Math.sqrt(s / n); };

/** Open the filter so pitch is easy to read from zero crossings. */
const open: DeviceEvent[] = [
  { t: 0, kind: 'param', id: 'cutoff', value: 8000 },
  { t: 0, kind: 'param', id: 'reso', value: 0 },
  { t: 0, kind: 'param', id: 'envmod', value: 0 },
  { t: 0, kind: 'param', id: 'slide', value: 200 },
];

describe(definition.name, () => {
  it('passes wubl device conformance', () => {
    const r = checkDevice(definition);
    console.log(`acid conformance: ${r.msPerBlock.toFixed(4)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it.each([
    { rate: 44100, wave: 0, poles: 0, releasing: false },
    { rate: SR, wave: 1, poles: 1, releasing: false },
    { rate: 96000, wave: 0, poles: 1, releasing: true },
  ])('retunes on the event sample at $rate Hz with wave $wave, poles $poles and release $releasing', ({ rate, wave, poles, releasing }) => {
    const h = harness(definition), unchanged = harness(definition);
    // At 220 Hz and start phase 0.25, the phase is just short of its third wrap.
    // The octave jump changes the edge correction of the event sample itself.
    const at = Math.floor(2.75 * rate / 220) - 1;
    const strike: DeviceEvent = { t:0, kind:'on', note:57, vel:0.7 };
    const setup: DeviceEvent[] = [...open,
      { t:0, kind:'param', id:'wave', value:wave },
      { t:0, kind:'param', id:'poles', value:poles }, strike,
    ];
    for (const voice of [h, unchanged]) {
      voice.core.handle({ type:'configure', sampleRate:rate, blockFrames:B, encoding:'f32' });
      voice.render(setup);
      while (voice.t + B <= at) voice.render();
    }
    const tail: DeviceEvent[] = releasing ? [{ t:at-16, kind:'off', note:57 }] : [];
    const index = (at - h.t) * 2;
    const retuned = h.render([...tail, { t:at, kind:'param', id:'tune', value:12 }]);
    const original = unchanged.render(tail);
    expect(retuned.slice(0,index)).toEqual(original.slice(0,index));
    expect(retuned[index]).not.toBe(original[index]);
  });

  it('retunes during an ongoing slide while continuing to glide', () => {
    const h = harness(definition), unchanged = harness(definition);
    const strike: DeviceEvent = { t:0, kind:'on', note:45, vel:0.7 };
    for (const voice of [h, unchanged]) voice.render([...open,strike]);
    const split = 251;
    const legato: DeviceEvent = { t:h.t + 53, kind:'on', note:57, vel:0.9 };
    const retuned = h.render([legato, { t:h.t + split, kind:'param', id:'tune', value:12 }]);
    const original = unchanged.render([legato]);
    expect(retuned.slice(0,split*2)).toEqual(original.slice(0,split*2));
    expect(retuned.slice(split*2)).not.toEqual(original.slice(split*2));
    let high = 0, low = 0;
    for (let i=0; i<24; i++) {
      high += crossings(h.render());
      low += crossings(unchanged.render());
    }
    expect(high / low).toBeGreaterThan(1.9);
    expect(high / low).toBeLessThan(2.1);
  });

  it('overlapping notes slide without retriggering; separate notes jump', () => {
    // Legato: A (note 45) held, then B (57) one octave up before A is released.
    const h = harness(definition);
    h.render([...open, { t: 0, kind: 'on', note: 45, vel: 0.5 }]);
    for (let i = 0; i < 9; i++) h.render();
    const base = crossings(h.render());
    const t = h.t;
    const first = crossings(h.render([{ t, kind: 'on', note: 57, vel: 0.5 }, { t: t + 100, kind: 'off', note: 45 }]));
    for (let i = 0; i < 40; i++) h.render();
    const end = crossings(h.render());
    expect(end).toBeGreaterThan(base * 1.8); // reached the octave
    expect(first).toBeLessThan(end * 0.85); // ...but glided there

    // Non-overlapping: release A first, then B jumps straight to pitch.
    const j = harness(definition);
    j.render([...open, { t: 0, kind: 'on', note: 45, vel: 0.5 }, { t: 400, kind: 'off', note: 45 }]);
    for (let i = 0; i < 4; i++) j.render();
    const jump = crossings(j.render([{ t: j.t, kind: 'on', note: 57, vel: 0.5 }]));
    expect(jump).toBeGreaterThanOrEqual(end - 1);
  });

  it('accent: high velocity is louder and brighter', () => {
    const play = (vel: number) => {
      const h = harness(definition);
      const out = [h.render([{ t: 0, kind: 'on', note: 40, vel }])];
      for (let i = 0; i < 6; i++) out.push(h.render());
      return rms(out);
    };
    expect(play(1)).toBeGreaterThan(play(0.4) * 1.2);
  });

  it('stays bounded at extreme settings', () => {
    for (const poles of [0, 1]) for (const note of [24, 48, 96]) {
      const h = harness(definition);
      const evs: DeviceEvent[] = [
        { t: 0, kind: 'param', id: 'cutoff', value: 8000 }, { t: 0, kind: 'param', id: 'reso', value: 1 },
        { t: 0, kind: 'param', id: 'envmod', value: 1 }, { t: 0, kind: 'param', id: 'drive', value: 1 },
        { t: 0, kind: 'param', id: 'accent', value: 1 }, { t: 0, kind: 'param', id: 'level', value: 1 },
        { t: 0, kind: 'param', id: 'poles', value: poles }, { t: 0, kind: 'on', note, vel: 1 },
      ];
      for (let b = 0; b < 100; b++) {
        const pcm = h.render(b === 0 ? evs : b === 50 ? [{ t: h.t, kind: 'param', id: 'cutoff', value: 40 }] : []);
        // One expect per block, not per sample: 600 blocks × 256 samples of expect timed out under CI load.
        const bad = pcm.findIndex((v) => !Number.isFinite(v) || Math.abs(v) > 1);
        expect(bad === -1 ? 'ok' : `sample ${bad} = ${pcm[bad]} (poles ${poles}, note ${note}, block ${b})`).toBe('ok');
      }
    }
  });

  it('declares SLD and ACC note fx', () => {
    expect(definition.noteFx?.map((f) => [f.id, f.name])).toEqual([['slide', 'SLD'], ['accent', 'ACC']]);
  });

  it('SLD ON slides from the previous note even when they do not overlap', () => {
    const play = (slide: boolean) => {
      const h = harness(definition);
      h.render([...open, { t: 0, kind: 'on', note: 45, vel: 0.5 }, { t: 400, kind: 'off', note: 45 }]);
      for (let i = 0; i < 4; i++) h.render();
      const t = h.t;
      const evs: DeviceEvent[] = slide ? [{ t, kind: 'fx', note: 57, id: 'slide', value: 1 }] : [];
      return crossings(h.render([...evs, { t, kind: 'on', note: 57, vel: 0.5 }]));
    };
    const jump = play(false);
    const slid = play(true);
    expect(slid).toBeLessThan(jump * 0.85);
  });

  it('SLD applies only to the note it was sent for', () => {
    const h = harness(definition);
    h.render([...open, { t: 0, kind: 'on', note: 45, vel: 0.5 }, { t: 400, kind: 'off', note: 45 }]);
    for (let i = 0; i < 4; i++) h.render();
    // fx for 50, but the note-on is 57: no slide.
    const pcm = h.render([{ t: h.t, kind: 'fx', note: 50, id: 'slide', value: 1 }, { t: h.t, kind: 'on', note: 57, vel: 0.5 }]);
    const ref = harness(definition);
    ref.render([...open, { t: 0, kind: 'on', note: 45, vel: 0.5 }, { t: 400, kind: 'off', note: 45 }]);
    for (let i = 0; i < 4; i++) ref.render();
    expect(Array.from(pcm)).toEqual(Array.from(ref.render([{ t: ref.t, kind: 'on', note: 57, vel: 0.5 }])));
  });

  it('ACC forces accent regardless of velocity', () => {
    const play = (vel: number, acc?: number) => {
      const h = harness(definition);
      const out = [h.render([...(acc !== undefined ? [{ t: 0, kind: 'fx' as const, note: 40, id: 'accent', value: acc }] : []), { t: 0, kind: 'on', note: 40, vel }])];
      for (let i = 0; i < 6; i++) out.push(h.render());
      return rms(out);
    };
    expect(play(0.4, 1)).toBeGreaterThan(play(0.4) * 1.2);
    expect(play(0.4, 0)).toBe(play(0.4));
  });
});
