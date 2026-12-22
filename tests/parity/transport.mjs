import assert from 'node:assert/strict';
import { score } from './song.mjs';

export function* clockRows(e, rate) {
  const { arrangement, bpm } = score(e);
  const grid = e.meterMap(arrangement.meter);
  const changes = e.compileTempo(arrangement.tempo, bpm);
  yield { changes, pulses: [...grid.pulses(1, 16_000)] };
  for (const speed of [20, 97.7, 137.31, 300]) {
    const seg = { frame0: 2 ** 32 + 11, tick0: 777, bpm: speed };
    for (const t of [0, 1, 239, 240, 241, 333, 573, 776, 777, 885, 3_359, 3_360, 3_840, 1_234_567_890]) {
      const f = e.frameAt(seg, t, rate);
      assert.equal(e.firstTickAtOrAfter(seg, f, rate), t);
      yield {
        f, before: e.tickAt(seg, f - 1, rate), after: e.firstTickAtOrAfter(seg, f + 1, rate),
        song: e.songFrame(changes, bpm, t, rate, seg.frame0), tempo: e.tempoAt(changes, bpm, t),
        next: e.nextTempoStep(changes, t), swing: e.swingTick(t, 0.425), snap: grid.snap(t, true),
        bar: grid.bar(t), position: grid.position(t),
      };
    }
  }
}

function reorder(s) {
  const order = [1, 2, 0, 3];
  const { tracks, arrangement } = s.project;
  s.reorderTracks(order);
  s.project = {
    ...s.project,
    tracks: order.map(i => tracks[i]),
    arrangement: { ...arrangement, lanes: order.map(i => arrangement.lanes[i]) },
  };
}

function arrangement(s) {
  let preview;
  return new Map([
    [0, () => s.play()],
    [2, () => {
      s.live(0, { kind: 'on', note: 49, vel: 0.37 });
      s.live(0, { kind: 'off', note: 49 });
      s.live(0, { kind: 'on', note: 49, vel: 0.53 });
      s.live(0, { kind: 'data', data: { action: 'touch', points: [5, 6] } });
    }],
    [3, () => s.live(0, { kind: 'off', note: 49 })],
    [6, () => s.live(1, { kind: 'on', note: 37, vel: 0.5 }, 0)],
    [7, () => s.live(1, { kind: 'off', note: 37 })],
    [12, () => {
      s.param('voice', 'cutoff', 333);
      s.param('tone', 'mix', 0.1);
      s.discardParams('tone');
    }],
    [18, () => { preview = s.previewNotes(0, s.project.tracks[0].slots[1]); }],
    [23, () => preview.stop()],
    [47, () => s.setRecording(true)],
    [48, () => s.launchScene(1)],
    [90, () => s.launch(2, 2)],
    [112, () => s.backToTimeline(0)],
    [128, () => s.seek(3_970)],
    [140, () => s.backToTimeline()],
    [171, () => s.setRecording(false)],
    [205, () => reorder(s)],
    [233, () => s.panic()],
    [296, () => s.stop()],
    [310, () => s.play(700)],
  ]);
}

function scenes(s) {
  return new Map([
    [0, () => {
      s.seek(63);
      s.launch(0, 1);
    }],
    [12, () => s.setRecording(true)],
    [19, () => s.launchScene(0)],
    [160, () => s.setBpm(147.07)],
    [361, () => s.setRecording(false)],
    [392, () => s.stop()],
    [398, () => {
      s.ignoreLoop = true;
      s.play();
      s.queueSceneAt(null, 2_161);
      s.queueSceneAt(2, 641);
      s.queueSceneAt(1, 641);
      s.queueSceneAt(0, 0);
    }],
  ]);
}

export function inspect(s, frame) {
  const tick = s.tickAtFrame(frame);
  return {
    tick, song: s.songTickAtFrame(frame), position: s.positionAt(frame),
    tracks: s.project.tracks.map((_, i) => s.trackAt(i, frame)),
    open: tick === null ? [] : s.openTakes(tick),
  };
}

export function* playbackRows(e, { rate, frames, session }) {
  const s = new e.Scheduler(score(e), rate, frames);
  const actions = session ? scenes(s) : arrangement(s);
  const start = session ? 0 : 2 ** 32 + 3 * frames;
  s.frontier = start;
  s.baseParam = (device, param) => {
    if (device === 'voice' && param === 'cutoff') return 830;
    if (device === 'tone' && param === 'mix') return 0.625;
  };
  let plays = 0;
  s.onPlay = () => { plays++; };
  for (let i = 0; i < 640; i++) {
    actions.get(i)?.();
    const plan = s.next(i % 11 !== 6);
    assert.equal(plan.t0, start + i * frames, 'The sample clock must advance while stopped');
    assert.equal(plan.frames, frames);
    yield { plan, plays, audible: inspect(s, plan.t0 - 1), end: inspect(s, s.frontier - 1) };
  }
  s.stop();
  yield { plan: s.next(), takes: s.drainTakes(), after: s.drainTakes(), stopped: inspect(s, s.frontier - 1) };
}
