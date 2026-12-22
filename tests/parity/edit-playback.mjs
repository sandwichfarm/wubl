import assert from 'node:assert/strict';
import { score } from './song.mjs';
import { inspect } from './transport.mjs';

// Each edit replaces only the changed parts of the immutable score. Keep
// the same sampled positions for both engines even if their state diverges.
function editor(s, seed) {
  const pick = n => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor(seed / 2 ** 32 * n);
  };
  const base = s.project;
  const change = patch => { s.project = { ...s.project, ...patch }; };
  const arrange = patch => change({ arrangement: { ...s.project.arrangement, ...patch } });
  const alterTrack = (index, fn) => change({ tracks: s.project.tracks.map((t, i) => i === index ? fn(t) : t) });
  const notes = () => {
    const clip = s.project.tracks[0].slots[0];
    const fx = [{ id: 'p:cutoff', value: 100 + pick(4_000) }];
    const note = { tick: 120 * pick(8), dur: 300 + pick(320), pitch: 60, vel: 0.875, fx };
    const next = { ...clip, notes: [note, ...clip.notes] };
    alterTrack(0, t => ({ ...t, slots: t.slots.with(0, next) }));
  };
  const curve = () => {
    const { automation } = base.arrangement;
    const points = [{ tick: 0, value: 10 + pick(500) }, { tick: 3_120, value: 500 + pick(5_000) }];
    const first = { ...automation[0], points };
    arrange({ automation: [first, ...automation.slice(1)] });
  };
  const loop = () => {
    const loop = { startTick: pick(900), endTick: 2_880 + pick(900), on: !!pick(2) };
    arrange({ loop });
  };
  const tempo = () => {
    const bpm = 75 + pick(85);
    change({ bpm, swing: pick(50) / 100 });
    s.setBpm(bpm);
    arrange({ tempo: pick(2) ? [{ tick: 555, bpm: bpm + 15, ramp: 487 }] : [] });
  };
  const lift = () => {
    const { lanes } = s.project.arrangement;
    arrange({ lanes: lanes.with(1, lanes[1].length ? [] : base.arrangement.lanes[1]) });
  };
  const edits = [notes, curve, lift, loop, tempo, () => arrange({ automation: [] }), () => s.seek(pick(4_500))];
  return i => {
    if (i % 7 === 0) s.param('voice', 'cutoff', 200 + pick(2_000));
    if (i % 11 === 0) edits[pick(edits.length)]();
    if (i % 43 === 3) s.live(2, { kind: 'on', note: 61, vel: pick(127) / 127 });
    if (i % 43 === 4) s.live(2, { kind: 'off', note: 61 });
  };
}

function moveRows(s) {
  const p = s.project;
  const swap = a => a.with(0, a[1]).with(1, a[0]);
  const to = swap(p.scenes.map((_, i) => i));
  const tracks = p.tracks.map(track => ({ ...track, slots: swap(track.slots) }));
  const lanes = p.arrangement.lanes.map(lane => lane.map(r => r.clip ? r : { ...r, slot: to[r.slot] }));
  s.remapRows(to);
  s.project = { ...p, scenes: swap(p.scenes), tracks, arrangement: { ...p.arrangement, lanes } };
}

function observe(s, plan) {
  return {
    plan, playing: s.playing, cue: s.cue, armed: s.recording, groove: s.grooveOnly,
    recorded: s.hasRecordedEvents, before: inspect(s, plan.t0 - 513), current: inspect(s, s.frontier - 1),
  };
}

export function* editRows(e, seed) {
  const original = score(e);
  const s = new e.Scheduler(original, 48_000, 512);
  const edit = editor(s, seed);
  const previews = [];
  const addPreview = row => previews.push(s.previewNotes(0, s.project.tracks[0].slots[row]));
  s.baseParam = (id, name) => id === 'voice' && name === 'cutoff' ? 830 : undefined;
  const actions = new Map([
    [0, () => s.play()],
    [5, () => addPreview(0)], [9, () => addPreview(1)],
    [10, () => previews[0].stop()], [24, () => previews[1].stop()],
    [48, () => s.launch(0, 0)], [61, () => moveRows(s)],
    [88, () => s.backToTimeline()], [103, () => moveRows(s)],
    [125, () => s.stop()], [127, () => s.seek(1_100.5)], [136, () => s.play()],
    [210, () => { s.project = original; s.setBpm(original.bpm); }],
    [260, () => s.panic()], [314, () => s.launchScene(1)],
    [367, () => s.backToTimeline()], [472, () => s.stop()],
  ]);
  for (let i = 0; i < 480; i++) {
    actions.get(i)?.();
    edit(i);
    const plan = s.next(i % 5 !== 0);
    const preview = previews.map(({ start, frames, cancelled }) => ({ start, frames, cancelled }));
    yield { ...observe(s, plan), preview };
  }
}

export function* launchRows(e) {
  const p = score(e);
  p.bpm = 120;
  p.launchQuantum = 3_840;
  p.arrangement = { ...p.arrangement, tempo: [], meter: [], loop: { ...p.arrangement.loop, on: false } };
  p.scenes[0].follow = { bars: 1, action: 'next' };
  const s = new e.Scheduler(p, 48_000, 512);
  const actions = new Map([
    [0, () => { s.setRecording(true); s.launchScene(0); }],
    // At 120 bpm, the manual, follow and last exact launch all reach the
    // same bar halfway through block 187. Release into a tail on bar three.
    [182, () => {
      s.launchScene(1);
      s.queueSceneAt(0, 3_840);
      s.queueSceneAt(2, 3_840);
      s.queueSceneAt(null, 7_680);
    }],
    [380, () => { s.setRecording(false); s.stop(); }],
    [382, () => { s.seek(730); s.launch(0, 0); }],
    [389, () => { assert.ok(s.grooveOnly); s.seek(111); }],
    [398, () => s.backToTimeline()],
    [586, () => { assert.equal(s.grooveOnly, false); s.stop(); }],
  ]);
  for (let i = 0; i < 600; i++) {
    actions.get(i)?.();
    const plan = s.next();
    yield { ...observe(s, plan), takes: i === 380 || i === 599 ? s.drainTakes() : undefined };
  }
}
