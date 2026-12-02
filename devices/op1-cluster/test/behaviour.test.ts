import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

/** Render `blocks` blocks of a held note after setting params; returns the concatenated PCM. */
function play(set: Record<string, number>, notes = [60], blocks = 6, extra: (h: ReturnType<typeof harness>, b: number) => DeviceEvent[] = () => []): Float32Array {
  const h = harness(definition);
  const pcm: number[] = [];
  for (let b = 0; b < blocks; b++) {
    const ev: DeviceEvent[] = b === 0
      ? [...Object.entries(set).map(([id, value]) => ({ t: 0, kind: 'param' as const, id, value })), ...notes.map((note) => ({ t: 1, kind: 'on' as const, note, vel: 0.9 }))]
      : extra(h, b);
    pcm.push(...h.render(ev));
  }
  return Float32Array.from(pcm);
}
const diff = (a: Float32Array, b: Float32Array): number => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i]! - b[i]!); return d / a.length; };
const rms = (a: Float32Array): number => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);

describe('cluster', () => {
  for (const id of ['waves', 'wenv', 'spread', 'unitor']) {
    it(`${id} changes the sound`, () => {
      expect(diff(play({ [id]: 5 }), play({ [id]: 95 }))).toBeGreaterThan(1e-3);
    });
  }
});

describe('shared synth layer', () => {
  it('UNISON stacks every voice on one note (louder, wider than POLY)', () => {
    const poly = play({ mode: 0 }); const uni = play({ mode: 3 });
    expect(rms(uni)).toBeGreaterThan(rms(poly) * 1.2);
    let side = 0; for (let i = 0; i < uni.length; i += 2) side += Math.abs(uni[i]! - uni[i + 1]!);
    expect(side).toBeGreaterThan(0);
  });
  it('MONO plays one note at a time', () => {
    const mono = play({ mode: 1, waves: 0 }, [60, 64, 67]);
    const one = play({ mode: 1, waves: 0 }, [67]);
    expect(diff(mono, one)).toBeLessThan(1e-6);
  });
  it('PORTA glides: a legato note starts at the old pitch', () => {
    const glide = (porta: number) => play({ mode: 2, porta }, [48], 8, (h, b) => (b === 2 ? [{ t: h.t, kind: 'on', note: 72, vel: 0.9 }] : []));
    expect(diff(glide(0), glide(80))).toBeGreaterThan(1e-3);
  });
  it('RELEASE lets the note ring after note-off', () => {
    const tail = (rel: number) => play({ rel }, [60], 10, (h, b) => (b === 2 ? [{ t: h.t, kind: 'off', note: 60 }] : []));
    const short = tail(0).subarray(512 * 2 * 6); const long = tail(90).subarray(512 * 2 * 6);
    expect(rms(long)).toBeGreaterThan(rms(short) * 5);
  });
  it('silent again after all voices release', () => {
    const pcm = play({ rel: 0 }, [60], 12, (h, b) => (b === 1 ? [{ t: h.t, kind: 'off', note: 60 }] : []));
    expect(rms(pcm.subarray(512 * 2 * 10))).toBe(0);
  });
});
