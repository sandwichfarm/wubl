import { describe, expect, it } from 'vitest';
import { emptyClip, emptyProject, type Project } from '@wubl/engine';
import { takePlacement, trimSilence } from '../src/audio-clips.ts';

const withTrack = (p: Project, i: number, f: (t: Project['tracks'][number]) => Project['tracks'][number]): Project => ({ ...p, tracks: p.tracks.map((t, j) => (j === i ? f(t) : t)) });
const noteClip = (name: string) => ({ ...emptyClip(name), notes: [{ tick: 0, dur: 240, pitch: 60, vel: 1 }] });

describe('where a take lands (decided before it records)', () => {
  const p = emptyProject('t');
  it('an empty track gets a sampler, in the asked slot', () => {
    expect(takePlacement(p, 2, 3, 0)).toEqual({ ok: true, track: 2, slot: 3, sampler: 'add', why: `${p.tracks[2]!.name} gets a sampler` });
  });
  it('a track that plays notes sends the take to the next empty track, and says so', () => {
    const q = withTrack(p, 0, (t) => ({ ...t, name: 'KIT', instrument: { id: 'd', kind: 'drums', params: {} }, slots: t.slots.map((c, r) => (r === 0 ? noteClip('A') : c)) }));
    const r = takePlacement(q, 0, 4, 0);
    expect(r).toMatchObject({ ok: true, track: 1, slot: 4, sampler: 'add' });
    if (typeof r !== 'string') expect(r.why).toBe('KIT plays notes on its drums, so the take goes on track 2');
  });
  it('a taken slot moves to the next empty one; no slot starts from the selected row', () => {
    const q = withTrack(p, 0, (t) => ({ ...t, instrument: { id: 's', kind: 'sampler', params: {} }, slots: t.slots.map((c, r) => (r === 1 || r === 2 ? emptyClip('X') : c)) }));
    expect(takePlacement(q, 0, 1, 0)).toMatchObject({ ok: true, track: 0, slot: 3, sampler: 'keep', why: 'slot 2 is taken, so slot 4' });
    expect(takePlacement(q, 0, undefined, 2)).toMatchObject({ ok: true, slot: 3, why: '' });
  });
  it('says why when it cannot record', () => {
    expect(takePlacement(p, 99, 0, 0)).toBe('there is no track 100');
    const full = withTrack(p, 0, (t) => ({ ...t, name: 'S', instrument: { id: 's', kind: 'sampler', params: {} }, slots: t.slots.map(() => emptyClip('X')) }));
    expect(takePlacement(full, 0, 0, 0)).toBe('S has no empty clip slot');
  });
});

describe('trimming a take', () => {
  const rate = 48000;
  /** Stereo: `pre` s of room noise, `body` s of tone, `post` s of room noise. */
  const take = (pre: number, body: number, post: number) => {
    const n = Math.round((pre + body + post) * rate), out = new Float32Array(n * 2);
    for (let f = 0; f < n; f++) {
      const t = f / rate;
      const x = t >= pre && t < pre + body ? 0.5 * Math.sin(2 * Math.PI * 220 * t) : 0.0004 * Math.sin(f * 1.7);
      out[f * 2] = x; out[f * 2 + 1] = x;
    }
    return out;
  };
  it('leaves out the silence at both ends, keeping a short lead-in and tail', () => {
    const r = trimSilence(take(1, 2, 1.5), true, rate);
    expect(r.start).toBeGreaterThan(0.97 * rate);
    expect(r.start).toBeLessThan(1 * rate);
    const end = r.start + r.frames;
    expect(end).toBeGreaterThan(3 * rate);
    expect(end).toBeLessThan(3.2 * rate);
  });
  it('a take on the song grid keeps its start (so it stays in time)', () => {
    const r = trimSilence(take(1, 2, 1.5), false, rate);
    expect(r.start).toBe(0);
    expect(r.frames).toBeLessThan(3.2 * rate);
  });
  it('all silence: kept whole', () => {
    const z = new Float32Array(rate * 2);
    expect(trimSilence(z, true, rate)).toEqual({ start: 0, frames: rate });
  });
});
