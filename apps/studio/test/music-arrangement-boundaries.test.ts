import { describe, expect, it } from 'vitest';
import {
  emptyArrangement, emptyClip, emptyProject, meterMap, newRegion, PPQ, TICKS_PER_BAR as BAR, type Project,
} from '@wubl/engine';
import { analyseMusic, flattenScope } from '../src/music/diagnose.ts';
import { copyTime, curvePoints, insertTime, layoutSections, mergeCurve, removeTime, type Curve } from '../src/music/sections.ts';

function song(): Project {
  const project = emptyProject();
  const sections = layoutSections(undefined, ['Intro', 'A', 'Bridge', 'B', 'Outro'].map((name, i) => ({ name, bars: i ? 2 : 1 })), 0);
  const ticks = [BAR - 1, 2 * BAR, 4 * BAR, 6 * BAR, 7 * BAR];
  return {
    ...project, context: { sections },
    arrangement: {
      ...emptyArrangement(),
      loop: { on: true, startTick: 3 * BAR, endTick: 4 * BAR },
      lanes: [[newRegion(0, BAR, 6 * BAR, 120)], [newRegion(1, 3 * BAR, 4 * BAR, 240)]],
      tempo: ticks.map((tick, i) => ({ tick, bpm: 120 + i })),
      markers: ticks.map((tick, i) => ({ tick, name: String(i) })),
      automation: [{ device: 'synth', param: 'pan', points: ticks.map((tick, i) => ({ tick, value: i / 4 })) }],
    },
  };
}

describe('song edits at tick and section boundaries', () => {
  it('moves tempo, automation and markers together and restores them on removing the inserted interval', () => {
    const source = song();
    const inserted = insertTime(source, 2 * BAR, BAR);
    const arr = inserted.arrangement!;
    const expected = [BAR - 1, 3 * BAR, 5 * BAR, 7 * BAR, 8 * BAR];
    expect(arr.tempo!.map(p => p.tick)).toEqual(expected);
    expect(arr.markers.map(m => m.tick)).toEqual(expected);
    expect(arr.automation![0]!.points.map(p => p.tick)).toEqual(expected);
    expect(arr.loop).toEqual({ on: true, startTick: 4 * BAR, endTick: 5 * BAR });
    expect(inserted.context!.sections![1]).toMatchObject({ startTick: BAR, lengthTicks: 3 * BAR });
    const restored = removeTime(inserted, 2 * BAR, BAR);
    expect(restored.context).toEqual(source.context);
    expect(restored.arrangement!.tempo).toEqual(source.arrangement!.tempo);
    expect(restored.arrangement!.automation).toEqual(source.arrangement!.automation);
    expect(insertTime(source, 0, 0)).toBe(source);
    expect(removeTime(source, 0, -1)).toBe(source);
  });

  it('cuts a half-open range, keeping a region tail in phase and both partial sections by identity', () => {
    const source = song();
    const edited = removeTime(source, 2 * BAR, 4 * BAR);
    const arr = edited.arrangement!;
    expect(edited.context!.sections!.map(s => [s.name, s.startTick / BAR, s.lengthTicks / BAR])).toEqual([
      ['Intro', 0, 1], ['A', 1, 1], ['B', 2, 1], ['Outro', 3, 2],
    ]);
    expect(edited.context!.sections!.map(s => s.id)).toEqual(source.context!.sections!.filter(s => s.name !== 'Bridge').map(s => s.id));
    expect(arr.lanes[0]!.map(r => [r.startTick, r.lengthTicks, r.offsetTicks])).toEqual([
      [BAR, BAR, 120], [2 * BAR, BAR, 5 * BAR + 120],
    ]);
    expect(arr.lanes[1]![0]).toMatchObject({ id: source.arrangement!.lanes[1]![0]!.id, startTick: 2 * BAR, offsetTicks: 3 * BAR + 240 });
    expect(arr.loop).toEqual({ on: true, startTick: 2 * BAR, endTick: 3 * BAR });
    expect(arr.tempo).toEqual([{ tick: BAR - 1, bpm: 120 }, { tick: 2 * BAR, bpm: 123 }, { tick: 3 * BAR, bpm: 124 }]);
    expect(arr.markers.map(m => m.name)).toEqual(['0', '3', '4']);
    expect(arr.automation![0]!.points.map(p => p.value)).toEqual([0, 0.75, 1]);
  });

  it('copies a slice before its source through the engine region editor with an independent clip id', () => {
    const source = song();
    const region = { ...newRegion(0, BAR, 3 * BAR, 120), clip: emptyClip() };
    const project = { ...source, arrangement: { ...source.arrangement!, lanes: [[region]] } };
    const next = copyTime(project, 2 * BAR, BAR, 0);
    const [copy, original] = next.arrangement!.lanes[0]!;
    expect(copy).toMatchObject({ startTick: 0, lengthTicks: BAR, offsetTicks: BAR + 120 });
    expect(copy!.clip!.id).not.toBe(region.clip.id);
    expect(original).toEqual({ ...region, startTick: 2 * BAR });
    expect(next.arrangement!.automation![0]!.points[0]).toEqual({ tick: 0, value: 0.25 });
    expect(project.arrangement.lanes[0]![0]).toBe(region);
  });

  it('lays sections across grouped 7/8 and 5/4 with the Rust meter grid', () => {
    const grid = meterMap([{ bar: 1, beats: 7, unit: 8, groups: [2, 2, 3] }, { bar: 3, beats: 5, unit: 4 }]);
    const sections = layoutSections(undefined, [{ name: 'Theme', bars: 2 }, { name: 'Response', bars: 3, description: 'Answer', energy: 0 }], 0, grid);
    expect(sections[0]).toMatchObject({ startTick: 0, lengthTicks: 6720 });
    expect(sections[1]).toMatchObject({ startTick: 6720, lengthTicks: 14400, energy: 0, description: 'Answer' });
  });

  it('leaves unrelated lanes and unsourced automation intact when overwriting instead of inserting', () => {
    const source = song();
    const result = copyTime(source, 8 * BAR, BAR, 2 * BAR, false);
    expect(result.arrangement).toEqual(source.arrangement);
    expect(result.arrangement!.automation![0]).toBe(source.arrangement!.automation![0]);
    expect(removeTime(source, 0, 9 * BAR).context).toBeUndefined();
    const blank = emptyProject();
    const copied = copyTime(blank, 2 * BAR, BAR, 0);
    expect(copied.arrangement!.automation).toBeUndefined();
    expect(removeTime(copied, 0, BAR).arrangement).toEqual(emptyArrangement());
  });
});

describe('automation edges', () => {
  const cycle: Curve = { from: -1, to: 1, startTick: 10, endTick: 26, periodTicks: 8, shape: 'lfo' };

  it('uses adjacent ticks at square transitions, saw resets and descending resets', () => {
    const square = curvePoints({ ...cycle, wave: 'square' });
    expect(square.map(p => [p.tick, p.value])).toEqual([[10, 1], [13, 1], [14, -1], [17, -1], [18, 1], [21, 1], [22, -1], [25, -1]]);
    const saw = curvePoints({ ...cycle, wave: 'saw' });
    expect(saw.map(p => [p.tick, p.value])).toEqual([[10, -1], [17, 1], [18, -1], [25, 1]]);
    expect(curvePoints({ ...cycle, wave: 'ramp_down' })).toEqual(saw.map(p => ({ ...p, value: -p.value })));
    expect(curvePoints({ ...cycle, wave: 'square', endTick: 200 * BAR }, 12)).toEqual(square);
  });

  it('places sharp edges independently of the sampling resolution, even at half ticks', () => {
    const odd = { ...cycle, endTick: 20, periodTicks: 5 };
    for (const wave of ['square', 'saw', 'ramp_down'] as const) {
      const points = curvePoints({ ...odd, wave, resolution: 1 });
      expect(curvePoints({ ...odd, wave, resolution: 256 })).toEqual(points);
      expect(points.map(p => p.tick)).toEqual(wave === 'square'
        ? [10, 12, 13, 14, 15, 17, 18, 19] : [10, 14, 15, 19]);
    }
  });

  it('samples a triangle at both peaks and wraps a sine exactly at the cycle boundary', () => {
    const full = { ...cycle, periodTicks: BAR, endTick: 10 + BAR * 2, resolution: 4 };
    const points = curvePoints({ ...full, wave: 'triangle' });
    expect(points.map(p => p.value)).toEqual([-1, 0, 1, 0, -1, 0, 1, 0, -1]);
    expect(points.map(p => p.tick)).toEqual(Array.from({ length: 9 }, (_, i) => 10 + i * PPQ));
    curvePoints(full).forEach((p, i) => expect(p.value).toBeCloseTo(points[i]!.value, 12));
  });

  it('clips a partial ramp, replaces its end inclusively and collapses zero-width changes to one point', () => {
    const points = curvePoints({ ...cycle, wave: 'saw', endTick: 21 });
    expect(points.at(-1)).toEqual({ tick: 21, value: 1 });
    const previous = [9, 10, 17, 21, 22].map(tick => ({ tick, value: 0 }));
    expect(mergeCurve(previous, points)).toEqual([previous[0], ...points, previous[4]]);
    expect(mergeCurve(previous, [])).toEqual(previous);
    expect(curvePoints({ ...cycle, endTick: 10 })).toEqual([{ tick: 10, value: 1 }]);
  });

  it('keeps a hold level and resolves repeated quantised points at very short cycle lengths', () => {
    expect(curvePoints({ ...cycle, shape: 'hold' })).toEqual([{ tick: 10, value: -1 }, { tick: 26, value: -1 }]);
    const tiny = curvePoints({ ...cycle, periodTicks: 1, wave: 'saw' });
    expect(tiny).toEqual(Array.from({ length: 16 }, (_, i) => ({ tick: 10 + i, value: 1 })));
    const single = curvePoints({ ...cycle, shape: 'step', resolution: 1 });
    expect(single).toEqual([{ tick: 10, value: 1 }, { tick: 26, value: 1 }]);
    const steps = curvePoints({ ...cycle, shape: 'step' });
    expect(steps.map(p => p.tick)).toEqual([10, 13, 14, 17, 18, 21, 22, 26]);
    const defaults = curvePoints({ from: 0, to: 1, startTick: 0, endTick: BAR, shape: 'lfo' });
    expect(defaults.map(p => p.tick)).toEqual(Array.from({ length: 9 }, (_, i) => i * PPQ / 2));
  });
});

it('keeps marker boundaries and distinguishes notes crossing a harmony change from releases on that tick', () => {
  const project = emptyProject();
  const chords = Array.from({ length: 4 }, (_, bar) => (bar % 2 ? [43, 62, 71] : [48, 64, 67])
    .map(pitch => ({ tick: bar * BAR, pitch, dur: BAR, vel: bar % 2 ? 0.81 : 0.8 }))).flat();
  const lead = [
    { tick: 3 * PPQ, pitch: 72, dur: 2 * PPQ, vel: 0.7 },
    { tick: 7 * PPQ, pitch: 71, dur: PPQ, vel: 0.8 },
    { tick: 11 * PPQ, pitch: 76, dur: 2 * PPQ, vel: 0.9 },
  ];
  const lanes = [chords, lead].map(notes => [{ ...newRegion(0, 0, 4 * BAR), clip: { ...emptyClip(), lengthTicks: 4 * BAR, notes } }]);
  const markers = [{ tick: 2 * BAR, name: 'Chorus' }, { tick: 0, name: 'Verse' }, { tick: 2 * BAR, name: 'Duplicate' }, { tick: 4 * BAR, name: 'After' }];
  const arranged = { ...project, arrangement: { ...emptyArrangement(), lanes, markers } };
  const report = analyseMusic(arranged, { scope: { kind: 'timeline' }, roles: { 0: 'chords', 1: 'lead' } });
  expect(report.chords).toEqual(['C', 'G', 'C', 'G']);
  expect(report.observations).toContain('Several sustained notes extend beyond chord changes into chords without their pitch (track 2: 2 notes).');
  expect(report.observations).toContain('Velocity barely varies on track 1 (0.8–0.81).');
  expect(report.arrangement!.map(s => [s.name, s.bars])).toEqual([['Verse', '1-2'], ['Chorus', '3-4']]);
});

it('uses the last marker before a crop and reports sorted entries and exits for sliced audio clips', () => {
  const project = emptyProject();
  const audio = { sample: 'sha256:' + '0'.repeat(64), start: 0, frames: 48000, gain: 0, bpm: 120 };
  const clip = {
    ...emptyClip(), audio, lengthTicks: BAR,
    notes: [64, 62, 60].map((pitch, i) => ({ tick: i === 0 ? PPQ : 0, pitch, dur: 120, vel: 0.8 })),
  };
  const region = (start: number) => ({ ...newRegion(0, start, BAR), clip });
  const lanes = [[region(0), region(BAR)], [region(BAR)], [region(2 * BAR)], [newRegion(7, BAR, BAR)]];
  const markers = [{ tick: 0, name: 'Intro' }, { tick: BAR - 1, name: 'Build' }, { tick: 2 * BAR, name: 'Drop' }];
  const arranged = { ...project, arrangement: { ...emptyArrangement(), lanes, markers } };
  const scope = { kind: 'timeline', startTick: BAR, endTick: 3 * BAR } as const;
  expect(flattenScope(arranged, { scope })[0]!.notes.map(n => [n.tick, n.pitch])).toEqual([[BAR, 60], [BAR, 62], [BAR + PPQ, 64]]);
  const report = analyseMusic(arranged, { scope });
  expect(report.arrangement).toMatchObject([
    { name: 'Build', tracks: [1, 2], bars: '2-2' },
    { name: 'Drop', tracks: [3], bars: '3-3', in: [3], out: [1, 2] },
  ]);
  expect(report.estimated_key).toBeUndefined();
});

it('picks the lowest bass and highest lead on repeating lanes with inferred or custom roles', () => {
  const project = emptyProject();
  const tracks = project.tracks.map((t, i) => ({ ...t, instrument: { id: 'm' + i, kind: i === 0 ? 'drums' : 'keys', params: {} } }));
  const lanes = [36, 44, 32, 65, 77].map((root, index) => {
    const notes = Array.from({ length: 4 }, (_, beat) => ({ tick: beat * PPQ, pitch: root + (index ? beat : 0), dur: 480, vel: 0.7 }));
    return [{ ...newRegion(0, 0, 8 * BAR), clip: { ...emptyClip(), notes, lengthTicks: BAR } }];
  });
  const arranged = { ...project, tracks, arrangement: { ...emptyArrangement(), lanes } };
  for (const roles of [undefined, { 1: 'keys', 2: 'keys', 3: 'keys', 4: 'keys' }]) {
    const report = analyseMusic(arranged, { scope: { kind: 'timeline' }, roles });
    expect(report.kick_bass).toMatchObject({ bass_track: 3, kicks: 32, together: 32 });
    expect(report.observations).toContain('Track 2 never changes between bars 1 and 8.');
    expect(report.observations).toContain('Lead melody (track 5) repeats the same bar unchanged for 8 bars (bars 1–8).');
  }
});

it('bounds dense top-line motif analysis to 4000 onsets while retaining the complete track count', () => {
  const pitches = [60, 62, 64, 65, 67, 63, 61, 60, 62, 68, 55, 58, 66, 59, 61, 64, 63, 61, 60, 65];
  const notes = Array.from({ length: 4096 }, (_, i) => ({ tick: i * 15, pitch: pitches[i % pitches.length]!, dur: 15, vel: 0.6 }));
  notes.push({ tick: 0, pitch: 24, dur: 15, vel: 0.7 });
  const clip = { ...emptyClip(), notes, lengthTicks: 16 * BAR };
  const project = { ...emptyProject(), arrangement: { ...emptyArrangement(), lanes: [[{ ...newRegion(0, 0, 16 * BAR), clip }]] } };
  const report = analyseMusic(project, { scope: { kind: 'timeline' }, roles: { 0: 'lead' } });
  expect(report.tracks[0]!.notes).toBe(4097);
  expect(report.motifs).toHaveLength(3);
  expect(report.motifs![0]).toMatchObject({ start: 'C4', count: 200, bars: [1, 2, 3, 4, 5, 6, 7, 8] });
});

it('retains the trailing silent section and the observation limit in a dense multi-track arrangement', () => {
  const project = emptyProject();
  const tracks = project.tracks.map((t, i) => ({ ...t, mute: i === 1 }));
  const lanes = tracks.map((_, i) => {
    const notes = [60 + i, 67 + i].map(pitch => ({ tick: 0, pitch, dur: PPQ, vel: 0.7 }));
    return [{ ...newRegion(0, 0, 8 * BAR), clip: { ...emptyClip(), notes, lengthTicks: BAR } }];
  });
  const markers = [{ tick: 8 * BAR, name: 'Rest' }];
  const p = { ...project, tracks, swing: 0.25, arrangement: { ...emptyArrangement(), lanes, markers } };
  const analysis = analyseMusic(p, { scope: { kind: 'timeline', endTick: 12 * BAR } });
  expect(analysis.project_swing).toBe(0.25);
  expect(analysis.tracks[1]).toMatchObject({ muted: true, role_guess: 'chords', polyphony: 2 });
  expect(analysis.arrangement!.at(-1)).toMatchObject({ name: 'Rest', energy: 0, tracks: [] });
  expect(analysis.observations).toContain('No new note starts in bars 9–12 (4 bars).');
  expect(analysis.observations).toHaveLength(14);
});
