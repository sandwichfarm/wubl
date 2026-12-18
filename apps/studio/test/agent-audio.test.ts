import { describe, expect, it } from 'vitest';
import { emptyProject, SAMPLE_RATE, TICKS_PER_BAR, type Project } from '@wubl/engine';
import * as C from '../src/audio-clips.ts';
import { ToolError } from '../src/agent/args.ts';
import { AUDIO_TOOLS, audioOut, clipAudio, fromBase64, resolveSample, trackBounce, type AudioStore } from '../src/agent/tools-audio.ts';

const ID = 'sha256:' + 'ab'.repeat(32);
const ID2 = 'sha256:' + 'cd'.repeat(32);
const info = (id: string, name: string, seconds: number) => ({ id, name, frames: seconds * SAMPLE_RATE, seconds, bytes: seconds * SAMPLE_RATE * 8, created: 0 });

/** A stand-in store: the pure audio-clips rules, no audio. */
function stub() {
  const infos = new Map([[ID, info(ID, 'amen.wav', 2)], [ID2, info(ID2, 'pad.wav', 4)]]);
  const s: any = {
    project: { ...emptyProject('t'), bpm: 120 } as Project,
    track: 0, scene: 0, armed: null, take: null, calls: [] as unknown[],
    samples: [...infos.values()],
    sampleUsage: { used: 3 * 1024 * 1024, budget: 256 * 1024 * 1024 },
    studio: { live: 'off', liveError: '' },
    audioWork: { info: (id: string) => infos.get(id) },
    stretchStatus: (c: any) => (c?.audio?.warp ? 'waiting' : 'off'),
    async placeSample(id: string, track: number, slot: number) {
      const i = infos.get(id)!;
      const clip = C.newAudioClip(C.clipName(i.name), { sample: id, start: 0, frames: i.frames, gain: 0, bpm: 120 }, s.project.bpm);
      const r = C.placeAudioClip(s.project, track, slot, clip);
      if (typeof r === 'string') return { ok: false, reason: r };
      s.project = r.project;
      return { ok: true, track: r.track, slot: r.slot, clip: clip.id, sample: id, sampler: r.sampler };
    },
    setAudio(track: number, slot: number, patch: C.AudioPatch) {
      const c = s.project.tracks[track].slots[slot];
      const next = C.patchAudio(c, patch, s.project.bpm, infos.get(c.audio.sample)?.frames);
      s.project = { ...s.project, tracks: s.project.tracks.map((t: any, i: number) => (i === track ? { ...t, slots: t.slots.map((x: any, j: number) => (j === slot ? next : x)) } : t)) };
      return { ok: true };
    },
    async sliceClip(track: number, slot: number, mode: C.SliceMode) {
      const c = s.project.tracks[track].slots[slot];
      const pts = C.slicePoints(c, mode);
      if (typeof pts === 'string') return { ok: false, reason: pts };
      const next = C.sliceClip(c, pts, s.project.bpm);
      s.project = { ...s.project, tracks: s.project.tracks.map((t: any, i: number) => (i === track ? { ...t, slots: t.slots.map((x: any, j: number) => (j === slot ? next : x)) } : t)) };
      return { ok: true, slices: next.audio?.slices?.length ?? 0 };
    },
    async deleteSample(id: string) { s.calls.push(['delete', id]); return { ok: true }; },
    async bounce(o: unknown) { s.calls.push(['bounce', o]); return { ok: false, reason: 'stub' }; },
    async armLive() { s.studio.live = 'on'; return true; },
    toggleArm(t: number) { s.armed = s.armed === t ? null : t; },
  };
  return s as AudioStore & { calls: unknown[] };
}
const sample = AUDIO_TOOLS.find((t) => t.name === 'sample')!;
const record = AUDIO_TOOLS.find((t) => t.name === 'record')!;

describe('audio agent tools', () => {
  it('reports the length of a bounced clip in its own bars', () => {
    const clip = C.newAudioClip('seven', { sample: ID, start: 0, frames: 84000, gain: 0, bpm: 120 }, 120, { lengthTicks: 3360 });
    expect(audioOut(stub(), { ...clip, meter: { beats: 7, unit: 8 } }).bars).toBe(1);
  });

  it('base64: plain, data URL and URL-safe decode; junk refused', () => {
    expect([...new Uint8Array(fromBase64('UklGRg=='))]).toEqual([82, 73, 70, 70]);
    expect([...new Uint8Array(fromBase64('data:audio/wav;base64,UklGRg'))]).toEqual([82, 73, 70, 70]);
    expect(new Uint8Array(fromBase64('-_8')).length).toBe(2);
    expect(() => fromBase64('not base64!')).toThrow(ToolError);
    expect(() => fromBase64('')).toThrow(ToolError);
  });

  it('samples resolve by id, hex prefix or name', () => {
    const s = stub();
    expect(resolveSample(s, ID)).toBe(ID);
    expect(resolveSample(s, 'cdcdcd')).toBe(ID2);
    expect(resolveSample(s, 'AMEN.WAV')).toBe(ID);
    expect(() => resolveSample(s, 'nope')).toThrow(/sample list|action list/);
  });

  it('clip audio: places a sample (sampler added), trims in seconds, validates ranges', async () => {
    const s = stub();
    const r: any = await clipAudio(s, 2, 1, { sample: 'amen.wav', start_seconds: 0.5, length_seconds: 1, gain_db: -6, warp: true });
    expect(r).toMatchObject({ ok: true, track: 3, slot: 2, sampler: 'add', sampler_added: true, sample: ID, start_seconds: 0.5, length_seconds: 1, gain_db: -6, warp: true, stretch: 'waiting' });
    expect(s.project.tracks[2].instrument?.kind).toBe(C.SAMPLER);
    await expect(clipAudio(s, 2, 1, { gain_db: 40 })).rejects.toThrow(/gain_db/);
    await expect(clipAudio(s, 2, 1, { start_seconds: 3 })).rejects.toThrow(/past the sample/);
    await expect(clipAudio(s, 2, 1, {})).rejects.toThrow(/pass sample/);
    await expect(clipAudio(s, 4, 1, { gain_db: 0 })).rejects.toThrow(/empty/);
  });

  it('sample: list shows use, delete refused while used, slice writes notes', async () => {
    const s = stub();
    await clipAudio(s, 0, 0, { sample: ID });
    const l: any = await sample.run(s, { action: 'list' });
    expect(l.samples.find((x: any) => x.sample === ID).used_by).toEqual([{ track: 1, slot: 1 }]);
    expect(l.budget_mb).toBe(256);
    expect(await sample.run(s, { action: 'delete', sample: ID })).toMatchObject({ ok: false });
    expect(await sample.run(s, { action: 'delete', sample: ID2 })).toEqual({ ok: true, deleted: ID2 });
    const sl: any = await sample.run(s, { action: 'slice', track: 1, slot: 1, count: 8 });
    expect(sl.slices).toBe(8);
    expect(sl.notes.map((n: any) => n.pitch)).toEqual([36, 37, 38, 39, 40, 41, 42, 43]);
    await expect(sample.run(s, { action: 'slice', track: 1, slot: 1, mode: '1/3' })).rejects.toThrow(ToolError);
    await expect(sample.run(s, { action: 'slice', track: 2, slot: 1 })).rejects.toThrow(/empty/);
    await expect(sample.run(s, { action: 'import' })).rejects.toThrow(/data \(base64\) or url/);
    await expect(sample.run(s, { action: 'import', url: 'file:///etc/passwd' })).rejects.toThrow(/http/);
  });

  it('bounce: options mapped to 0-based, bad targets refused', async () => {
    const s = stub();
    await clipAudio(s, 0, 0, { sample: ID });
    await trackBounce(s, { what: 'clip', track: 1, slot: 1, tail_seconds: 2, into_track: 5, into_slot: 1 });
    expect(s.calls.at(-1)).toEqual(['bounce', { what: 'clip', track: 0, slot: 0, tail: 2, into: { track: 4, slot: 0 } }]);
    await trackBounce(s, { what: 'scene', scene: 2, all_tracks: true, tap: 'post-fader' });
    expect(s.calls.at(-1)).toEqual(['bounce', { what: 'scene', row: 1, tap: 'post-fader' }]);
    await expect(trackBounce(s, { what: 'clip', track: 2, slot: 1 })).rejects.toThrow(/empty/);
    await expect(trackBounce(s, { what: 'clip', track: 1, slot: 1, into_track: 1, into_slot: 1 })).rejects.toThrow(/not empty/);
    await expect(trackBounce(s, { what: 'clip', track: 1, slot: 1, into_track: 2 })).rejects.toThrow(/together/);
    expect(TICKS_PER_BAR).toBeGreaterThan(0);
  });

  it('record: arm sets the track once the input is on, disarm clears it', async () => {
    const s = stub();
    expect(await record.run(s, { action: 'arm', track: 3 })).toEqual({ ok: true, armed: 3, live: 'on' });
    expect(s.armed).toBe(2);
    expect(await record.run(s, { action: 'arm', track: 3 })).toMatchObject({ armed: 3 });
    expect(s.armed).toBe(2);
    await record.run(s, { action: 'disarm' });
    expect(s.armed).toBeNull();
    await expect(record.run(s, { action: 'stop' })).rejects.toThrow(/no take/);
  });
});
