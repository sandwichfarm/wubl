import assert from 'node:assert/strict';

const sample = digit => 'sha256:' + digit.repeat(64);
const ref = (id, kind, params = {}) => ({ id, kind, params });
const region = (id, slot, startTick, lengthTicks, offsetTicks = 0) => ({ id, slot, startTick, lengthTicks, offsetTicks });
const note = (tick, dur, pitch, vel, fx) => ({ tick, dur, pitch, vel, ...(fx ? { fx } : {}) });

function lead() {
  const lock = value => ({ id: 'p:cutoff', value });
  return {
    id: 'melody', name: 'Lead', lengthTicks: 1_920,
    // Imported notes can be unsorted. Two overlap at the same pitch with
    // different locks, and the final note sustains across a clip boundary.
    notes: [
      note(1_800, 360, 65, 0.9),
      note(0, 620, 60, 0.75, [lock(300), { id: 'slide', value: 1 }]),
      note(240, 150, 60, 0.5, [lock(1_500)]),
      note(240, 90, 67, 1, [{ id: 'p:unknown', value: 42 }]),
      note(481, 240, 64, 0.25),
    ],
  };
}

function samples() {
  const audio = {
    sample: sample('a'), start: 17, frames: 48_001, gain: -3, bpm: 105,
    reverse: true, warp: true, slices: [0, 4_321, 17_111],
    stretched: { sample: sample('b'), bpm: 123.45 },
  };
  return {
    id: 'chop', name: 'Chopped take', lengthTicks: 960, audio,
    notes: [note(0, 90, 36, 1), note(240, 180, 37, 0.9), note(720, 120, 38, 0.5)],
  };
}

function performanceTracks(e) {
  const [a, b, c] = ['lead', 'chops', 'keys'].map((id, i) => ({ ...e.newTrack(i), id }));
  a.instrument = ref('voice', 'poly', { cutoff: 830, detune: 0.27 });
  a.slots[0] = lead();
  a.slots[1] = {
    id: 'odd', name: 'Five', lengthTicks: 2_400, meter: { beats: 5, unit: 8, groups: [3, 2] },
    notes: [note(0, 1, 72, 0.9), note(960, 720, 67, 0.7)],
  };
  a.effects = [{ ...ref('tone', 'fx-filter'), ms: 'side', mix: 0.625 }];
  a.sends = [{ db: -9 }, { db: -24, pre: true }];
  a.output = 'bus';
  b.instrument = { ...ref('tape', 'sampler'), sidechain: 'lead' };
  b.slots[0] = samples();
  b.output = 'bus';
  b.sends = [null, { db: -12 }];
  c.instrument = {
    ...ref('multi', 'sampler'), sidechain: 'live',
    keymap: { rr: 'random', zones: ['c', 'd'].map((digit, i) => ({
      sample: sample(digit), frames: 12_345, start: 5 + i, lo: 48, hi: 84, root: 60, tune: 25 * i,
    })) },
  };
  c.slots[0] = { id: 'keys-a', name: 'Keys', lengthTicks: 720, notes: [note(0, 200, 61, 0.95), note(360, 90, 61, 0.2)] };
  c.slots[2] = { ...c.slots[0], id: 'keys-b', notes: [note(479, 60, 67, 1)] };
  return [a, b, c, { ...e.newTrack(3, { group: true }), id: 'bus', sends: [{ db: -6 }] }];
}

export function score(e) {
  const p = e.emptyProject('Night train · 東京');
  p.tracks = performanceTracks(e);
  p.returns[0].effects = [ref('room', 'fx-reverb')];
  p.masterEffects = [ref('final', 'fx-limit')];
  p.scenes[0].follow = { bars: 1, action: 'any', chance: 0.75 };
  p.scenes[1].follow = { bars: 1, action: 'next' };
  p.scenes[2].follow = { bars: 1, action: 'first' };
  p.bpm = 123.45;
  p.swing = 0.425;
  p.launchQuantum = 240;
  p.arrangement = {
    lanes: [
      [region('phrase', 0, 0, 2_400), region('reply', 1, 2_400, 2_400, 37)],
      [region('audio', 0, 3, 5_760, 111)],
      [region('keys', 0, 0, 3_120), { ...region('fill', 2, 3_360, 1_440), clip: { ...lead(), id: 'free' } }],
      [],
    ],
    meter: [{ bar: 1, beats: 7, unit: 8, groups: [2, 2, 3] }, { bar: 2, beats: 3, unit: 4 }],
    tempo: [{ tick: 333, bpm: 97.7, ramp: 719 }, { tick: 885, bpm: 132.09 }],
    automation: [
      { device: 'voice', param: 'cutoff', points: [{ tick: 0, value: 100 }, { tick: 1_107, value: 4_501 }] },
      { device: 'tone', param: 'mix', points: [{ tick: 28, value: 0 }, { tick: 760, value: 1 }] },
      { device: 'mix:lead', param: 'send:ret-b', points: [{ tick: 140, value: -17 }] },
    ],
    markers: [{ tick: 2_400, name: 'B' }],
    loop: { startTick: 257, endTick: 4_081, on: true },
  };
  assert.equal(e.checkProject(p), p, 'The performance fixture must remain loadable');
  return p;
}

export function* projectRows(e) {
  const p = score(e);
  const legacy = e.emptyProject();
  legacy.tracks.forEach((track, i) => { track.id = 'empty-' + i; });
  legacy.tracks[0].slots[2] = lead();
  legacy.tracks[3].volume = -Infinity;
  for (const [source, rows] of [[legacy, 8], [p, 16]]) {
    const file = e.projectFileJson(source);
    const parsed = JSON.parse(file);
    assert.equal(parsed.scenes.length, rows);
    assert.equal(e.checkProject(parsed), parsed);
    const restored = e.normalizeProject(parsed);
    yield { file, saved: e.projectFileJson(restored), restored };
  }
  const bad = [
    null, {}, { ...p, bpm: 19 }, { ...p, tracks: [] }, { ...p, scenes: p.scenes.slice(0, 9) },
    { ...p, tracks: [{ ...p.tracks[0], editor: 'other' }] },
    { ...p, arrangement: { ...p.arrangement, meter: [{ bar: 1, beats: 7, unit: 8, groups: [3, 3] }] } },
    { ...p, returns: [{ effects: [{ kind: 'fx-limit' }] }] },
  ];
  for (const value of bad) {
    const reason = e.checkProject(value);
    assert.equal(typeof reason, 'string');
    yield reason;
  }
  const lane = p.arrangement.lanes[0];
  const split = e.placeRegion(lane, region('replacement', 1, 300, 180, 75));
  assert.equal(new Set(split.map(r => r.id)).size, 4);
  assert.match(split[2].id, /^rgn-/);
  yield split.map((r, i) => i === 2 ? { ...r, id: 'split' } : r);
  let clip = lead();
  for (const [startTick, endTick, grid] of [[-60, 1, 120], [1_899, 2_120, 240], [3_840, 6_000, 0]]) {
    clip = e.recordNote(clip, { startTick, endTick, pitch: 60, vel: 1.05 }, grid);
    yield clip;
  }
  p.tracks[0].pan = -2;
  p.tracks[0].sends.push({ db: 6 });
  p.tracks[2].output = 'missing';
  p.arrangement.automation.push({ device: 'missing', param: 'level', points: [{ tick: 0, value: 0 }] });
  p.arrangement.tempo.push({ tick: 333, bpm: 121.57 }, { tick: -1, bpm: 300 });
  yield e.normalizeProject({ ...p, swing: 1.2, launchQuantum: -1 });
}

function context(variant) {
  return {
    brief: {
      title: 'After dark', genre: ['house', null, '  '], bpm: 327,
      targets: { lufs: { max: -15, min: -11 }, width: { min: 0.6 } },
      production: { scene: 'room', key: 'G', unwanted: 42 },
    },
    roles: { keys: 'pads', lead: 'solo', discard: '' },
    notes: [null, { id: 'memory', by: 'agent', kind: 'preference', text: 'Keep the accents' }],
    locks: ['info', 'tempo', 'voice:cutoff', '   '],
    sections: [
      { id: 'b', name: 'Chorus', startTick: 960, lengthTicks: 1_920, energy: 1.1 },
      { id: 'a', name: 'Verse', startTick: 0, lengthTicks: 959.5, energy: 0.4 },
    ],
    motifs: [{ name: 'Call', track: 'lead', clip: 'melody' }],
    variants: [{ id: 'night', name: 'Night', project: variant }, { id: 'bad', name: 'Broken', project: {} }],
    objectives: [{
      id: 'clarity', goal: 'Keep the keys audible', range: { bars: [1, 3.9] }, max_iterations: 99,
      criteria: [{ text: 'Volume', probe: 'lufs', better: 'up', threshold: 1.2, unit: 'LU' }],
      keep: [{ text: 'Stereo', probe: 'width', direction: 'preserve', tolerance: 0.13 }],
      baseline: { measures: { width: 0.82, lufs: -13.1 }, project: variant },
      iterations: [null, {
        note: 'Trim the bass', measures: { lufs: -12, width: NaN }, judged: { clarity: 'better' }, project: variant,
      }],
    }],
  };
}

export function* documentRows(e) {
  const pubkey = 'f'.repeat(64);
  const meta = {
    authors: ['AR\t Li', '  ar  li ', 'Aki', 5],
    tags: ['##Night', 'Night', '  ÉTÉ  ', '#東京', 'p'.repeat(31) + '🎧'],
    created: 1_765_432_100_000.6, about: '  An echo\nfrom home.  ', license: ' CC-BY-4.0 ',
    origin: { pubkey, address: '36787:' + pubkey + ':test', title: '  Night \n Train', license: 'https://example.com/rights' },
  };
  yield e.normalizeMeta(meta);
  const song = e.emptyProject('Snapshots');
  song.tracks.forEach((track, i) => { track.id = 'snapshot-' + i; });
  // A modern variant keeps the whole document at 16 rows. A matching legacy
  // layout allows the outer project and all nested snapshots to compact to 8.
  for (const [variant, count] of [[score(e), 16], [song, 8]]) {
    const restored = e.normalizeProject({ ...song, meta, context: context(variant) });
    const file = e.projectFileJson(restored);
    const saved = JSON.parse(file);
    const { variants, objectives } = saved.context;
    assert.equal(variants.length, 1);
    for (const snapshot of [saved, variants[0].project, objectives[0].baseline.project, objectives[0].iterations[0].project]) {
      assert.equal(snapshot.scenes.length, count);
    }
    yield { file, sections: [0, 959, 960, 2_880].map(t => e.sectionAt(restored, t)) };
    yield e.projectFileJson(e.normalizeProject(saved));
  }
}
