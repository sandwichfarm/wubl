import assert from 'node:assert/strict';
import test from 'node:test';
import { observeRoute } from './route-playback.mjs';

function session() {
  const starting = [1061, 58, 3085];
  let blocks = starting;
  const subscriptions = new Set();
  const studio = {
    audio: { diagnostics: { callbacks: 6184 } }, audibleFrame: 791552,
    health: () => starting.map((value, id) => ({ id, blocks: value })),
    healthOf: id => ({ blocks: blocks[id] }), meters: { master: [0, 0] },
    subscribe(fn) {
      subscriptions.add(fn);
      return () => subscriptions.delete(fn);
    },
  };
  const events = [];
  const s = {
    studio, meters: { master: [0, 0] }, audioError: '', xruns: 0,
    backToTimeline() { events.push('timeline'); },
    seek(tick) { events.push(tick); },
    togglePlay() { events.push('play'); },
  };
  function sample({ frames, callbacks, master, progress, playing = true }) {
    studio.audibleFrame = 791552 + frames;
    studio.audio.diagnostics.callbacks = 6184 + callbacks;
    blocks = starting.map((n, i) => n + progress[i]);
    s.playing = playing;
    s.meters.master = [0, master];
    studio.meters.master = [master, 0];
    for (const fn of subscriptions) fn();
  }
  return { s, events, sample, subscriptions };
}

test('a brief peak between two quiet hidden-window paints can prove playback', () => {
  const { s, events, sample, subscriptions } = session();
  const { report, unsubscribe } = observeRoute(s);
  assert.deepEqual(events, ['timeline', 0, 'play']);
  sample({ frames: 512, callbacks: 0, master: 0, progress: [1, 0, 1], playing: false });
  assert.equal(report.passed, undefined);
  sample({ frames: 10240, callbacks: 80, master: 0.04, progress: [20, 19, 20] });
  sample({ frames: 48640, callbacks: 376, master: 0.008338, progress: [95, 95, 95] });
  assert.equal(report.passed.master, 0.04);
  assert.equal(report.passed.frames, 10240);
  assert.deepEqual(report.passed.blocks, [20, 19, 20]);
  unsubscribe();
  assert.equal(subscriptions.size, 0);
});

test('each threshold must be met in a single observation', () => {
  const { s, sample } = session();
  const { report, unsubscribe } = observeRoute(s);
  const good = { frames: 4097, callbacks: 1, master: 0.011, progress: [1, 1, 1] };
  for (const change of [
    { playing: false }, { frames: 4096 }, { callbacks: 0 },
    { master: 0.01 }, { progress: [1, 0, 1] }, { master: 0 },
  ]) {
    sample({ ...good, ...change });
    assert.equal(report.passed, undefined);
  }
  assert.equal(report.samples, 6);
  assert.equal(report.uiPeak, 0.011);
  assert.equal(report.latest.master, 0);
  sample(good);
  assert.equal(report.passed.callbacks, 1);
  unsubscribe();
});

test('a missing processor still prevents playback', () => {
  const { s, events } = session();
  s.studio.health = () => [];
  assert.throws(() => observeRoute(s), /three processors/);
  assert.deepEqual(events, []);
});
