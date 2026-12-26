import { describe, expect, it } from 'vitest';
import { checkProject, compileTempo, emptyProject, mixDevice, newRegion, newTrack, normalizeProject, Scheduler, sendParam, songFrame, TICKS_PER_BAR, withSend, zoneFor, type Project } from '@wubl/engine';
import { barsCovering, flattenTrack, samplesUsed, trackSamples } from '../src/audio-clips.ts';
import { builtinPin } from '../src/builtin-projection.ts';

const SR = 48000;
const B = 512;
const BAR = TICKS_PER_BAR;
const FROZEN = 'sha256:' + 'f'.repeat(64);
/** Ten seconds and a bit at 48 kHz: not a whole number of bars. */
const FRAMES = 10 * SR + 1234;

/** Track 0 frozen (a synth and two effects, automated), in a group, sending to return A, with strip settings. */
function frozenSong(extra: (p: Project) => Project = (p) => p): Project {
  const p0 = emptyProject();
  const g = newTrack(1, { group: true, name: 'BUS' });
  const clip = { id: 'c', name: 'C', lengthTicks: BAR, notes: [{ tick: 0, dur: 120, pitch: 60, vel: 0.8 }] };
  const t0 = withSend({
    ...p0.tracks[0]!, name: 'LEAD', volume: -3, pan: 0.25, output: g.id, hpf: 90, width: 0.5,
    instrument: { id: 'syn', kind: 'poly', params: { cut: 0.3 } },
    effects: [{ id: 'fx1', kind: 'fx-delay', params: {} }, { id: 'fx2', kind: 'fx-reverb', params: {}, mix: 0.3 }],
    slots: p0.tracks[0]!.slots.map((c, j) => (j === 0 ? clip : j === 2 ? { ...clip, id: 'c2' } : c)),
    frozen: { sample: FROZEN, frames: FRAMES, at: 1 },
  }, 0, { db: -6 });
  const tracks = [t0, g, ...p0.tracks.slice(1, 3)];
  const lanes = tracks.map((_, i) => (i === 0 ? [newRegion(0, 0, 4 * BAR), newRegion(2, 4 * BAR, 2 * BAR)] : i === 2 ? [newRegion(0, 0, BAR)] : []));
  const automation = [
    { device: 'fx1', param: 'time', points: [{ tick: 0, value: 0.2 }] },
    { device: mixDevice(t0.id), param: 'volume', points: [{ tick: 0, value: -3 }, { tick: BAR, value: -9 }] },
    { device: mixDevice(t0.id), param: sendParam(p0.returns![0]!.id), points: [{ tick: 0, value: -6 }] },
  ];
  return extra(normalizeProject({ ...p0, tracks, arrangement: { lanes, loop: { startTick: 0, endTick: BAR, on: false }, markers: [], automation } }));
}

describe('flatten a frozen track', () => {
  it('refuses a track that is not frozen', () => {
    const p = normalizeProject(emptyProject());
    expect(flattenTrack(p, 0, { sample: FROZEN, frames: FRAMES })).toMatch(/not frozen/);
    expect(flattenTrack(p, 40, { sample: FROZEN, frames: FRAMES })).toMatch(/no track/);
  });

  it('becomes an audio track: the sampler, one clip of the frozen sample, one region from tick 0', () => {
    const p = frozenSong();
    const q = flattenTrack(p, 0, { sample: FROZEN, frames: FRAMES, samplerId: 'smp', clipId: 'flat', regionId: 'r' });
    if (typeof q === 'string') throw new Error(q);
    const t = q.tracks[0]!;
    expect(t.frozen).toBeUndefined();
    expect(t.instrument).toEqual({ id: 'smp', kind: 'sampler', pin: builtinPin('sampler'), params: {} });
    expect(t.effects).toEqual([]);
    expect(t.slots.filter(Boolean).length).toBe(1);
    const clip = t.slots[0]!;
    const bars = barsCovering(p, FRAMES);
    expect(clip.lengthTicks).toBe(bars * BAR);
    expect(clip.audio).toEqual({ sample: FROZEN, start: 0, frames: FRAMES, gain: 0, bpm: p.bpm });
    expect(clip.notes).toEqual([{ tick: 0, dur: bars * BAR, pitch: 60, vel: 1 }]);
    expect(q.arrangement!.lanes[0]).toEqual([{ id: 'r', slot: 0, startTick: 0, lengthTicks: bars * BAR, offsetTicks: 0 }]);
    // The rest of the project is untouched.
    expect(q.arrangement!.lanes[2]).toEqual(p.arrangement!.lanes[2]);
    expect(q.tracks.slice(1)).toEqual(p.tracks.slice(1));
    expect(trackSamples(t)).toEqual([FROZEN]);
    expect(samplesUsed(q).has(FROZEN)).toBe(true);
    // A valid project that loads unchanged.
    expect(normalizeProject(checkProject(JSON.parse(JSON.stringify(q))) as Project)).toEqual(normalizeProject(q));
  });

  it('keeps the strip: id, name, colour, fader, pan, sends, output, tone, width and strip automation; drops module automation', () => {
    const p = frozenSong();
    const q = flattenTrack(p, 0, { sample: FROZEN, frames: FRAMES }) as Project;
    const a = p.tracks[0]!, b = q.tracks[0]!;
    for (const k of ['id', 'name', 'color', 'volume', 'pan', 'mute', 'solo', 'sends', 'output', 'hpf', 'width'] as const) expect(b[k]).toEqual(a[k]);
    const lanes = q.arrangement!.automation!.map((l) => `${l.device}/${l.param}`);
    expect(lanes).toEqual([`${mixDevice(a.id)}/volume`, `${mixDevice(a.id)}/${sendParam(p.returns![0]!.id)}`]);
  });

  it('plays the frozen audio as the frozen track did: unity, untransposed, from its first frame, at song start, to the end', () => {
    const p = frozenSong();
    const q = flattenTrack(p, 0, { sample: FROZEN, frames: FRAMES }) as Project;
    const clip = q.tracks[0]!.slots[0]!;
    // The zone the note plays: the whole frozen sample from frame 0, gain 1, no pitch change.
    expect(zoneFor(clip.audio!, 60, q.bpm, SR)).toEqual({ sample: FROZEN, start: 0, frames: FRAMES, semis: 0, gain: 1 });
    // The scheduler starts it on the frame where the song is at tick 0 (where the frozen track's audio starts),
    // at full velocity, and holds it at least as long as the audio.
    const s = new Scheduler(q, SR, B);
    s.play(0);
    let on: { t: number; vel: number } | null = null;
    let off: number | null = null;
    let anchor: number | null = null;
    for (let b = 0; b < Math.ceil((FRAMES + 4 * SR) / B); b++) {
      const plan = s.next();
      if (anchor === null && plan.song.length) anchor = plan.song[0]!.frame;
      for (const e of plan.notes[0] ?? []) {
        if (e.kind === 'zone') expect(e).toMatchObject({ sample: FROZEN, start: 0, frames: FRAMES, semis: 0, gain: 1 });
        if (e.kind === 'on') { expect(on).toBeNull(); on = { t: e.t, vel: e.vel }; }
        if (e.kind === 'off' && off === null) off = e.t;
      }
    }
    expect(on).toEqual({ t: anchor, vel: 1 });
    expect(off! - on!.t).toBeGreaterThanOrEqual(FRAMES);
  });

  it('covers the audio under a tempo map (a faster song needs more bars)', () => {
    const fast = frozenSong((p) => ({ ...p, arrangement: { ...p.arrangement!, tempo: [{ tick: 0, bpm: p.bpm }, { tick: BAR, bpm: 200 }] } }));
    const bars = barsCovering(fast, FRAMES);
    const steps = compileTempo(fast.arrangement!.tempo!, fast.bpm);
    expect(songFrame(steps, fast.bpm, bars * BAR, SR, 0)).toBeGreaterThanOrEqual(FRAMES);
    expect(songFrame(steps, fast.bpm, (bars - 1) * BAR, SR, 0)).toBeLessThan(FRAMES);
    expect(bars).toBeGreaterThan(barsCovering(frozenSong(), FRAMES));
    const q = flattenTrack(fast, 0, { sample: FROZEN, frames: FRAMES }) as Project;
    expect(q.tracks[0]!.slots[0]!.lengthTicks).toBe(bars * BAR);
  });
});
