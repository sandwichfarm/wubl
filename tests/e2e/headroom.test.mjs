import assert from 'node:assert/strict';
import test from 'node:test';
import { assertHealthy, assertProgress, awaitPlayback, checkStartup, observeHeadroom } from './fixtures/headroom.mjs';

// Model one Playwright evaluation at a time and publish only when the test asks.
function fixture(t) {
  const loaded = Array.from({ length:64 }, (_, n) => n === 63
    ? { id:'master', kind:'fx-squash', track:72, slot:1 }
    : { id:'voice-' + n, kind:'poly', track:n, slot:0 });
  const sessions = loaded.map(({ id, ...slot }) => ({
    info:{ ...slot, instanceId:id, status:'streaming' }, ready:true, blocks:0, outstanding:0,
  }));
  const listeners = new Set();
  const studio = {
    devices:new Map(sessions.map(s => [s.info.instanceId, s])),
    deviceInfos:() => sessions.map(s => s.info),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    jobs:new Map(), mounting:new Map(), scheduler:{ frontier:512 }, healthLog:[],
    xruns:0, skippedBlocks:0, lostBlocks:0, cancelledChains:0,
    sendRender:() => true,
    stopDevice(session) { session.info.status = 'stopped'; },
    onBlock(session, block) {
      if (!block.owned) return;
      session.blocks++;
      block.pcm.buffer.transfer();
    },
  };
  const store = { studio, devices:structuredClone(studio.deviceInfos()), playing:true };
  globalThis.window = { __wubl:store };
  t.after(() => { delete globalThis.window; });
  observeHeadroom({ masterRing:72, trackVocoder:4, liveVocoder:5, loaded });
  const publish = () => {
    store.devices = structuredClone(studio.deviceInfos());
    for (const listener of listeners) listener();
  };
  const page = {
    evaluate: (fn, input) => structuredClone(fn(input)),
    waitForFunction(fn, input) {
      this.onWait?.();
      if (!fn(input)) throw Error('Condition unmet');
    },
  };
  return { page, publish, sessions, store, studio, listeners };
}

test('a failed 64-module launch keeps both readiness views and the original timeout', async t => {
  const { page, studio, sessions } = fixture(t);
  const timeout = Error('Workload modules did not become ready');
  const fail = () => { throw timeout; };
  studio.mounting.set('one', 42);
  sessions[3].info.status = 'stopped';
  sessions[3].info.error = 'admission failed';
  sessions[4].info.status = 'starved';
  await assert.rejects(checkStartup(page, fail, { modules:64 }), error => {
    assert.equal(error.cause, timeout);
    assert.match(error.message, /"engine":\{"streaming":62,"stopped":1,"starved":1\}/);
    assert.match(error.message, /"ui":\{"streaming":64\}/);
    assert.match(error.message, /"mounting":1/);
    assert.match(error.message, /admission failed/);
    return true;
  });
  assert.equal(await checkStartup(page, ({ modules }) => modules, { modules:64 }), 64);
});

test('a failure after Play records the partial signal and preserves the failed condition', async t => {
  const { page, store, studio, sessions } = fixture(t);
  const h = window.__headroom;
  store.live = 'on';
  studio.liveStats = () => ({ frames:512 });
  h.trackInput = true;
  sessions[0].info.status = 'starved';
  studio.onBlock(sessions[1], { t0:0, owned:true, pcm:Float32Array.of(0.5) });
  await assert.rejects(awaitPlayback(page), error => {
    assert.equal(error.cause.message, 'Condition unmet');
    const event = JSON.parse(error.message.slice('Playback incomplete '.length));
    assert.deepEqual(event.signal, {
      playing:true, live:'on', liveFrames:512, liveInput:false, trackInput:true, complete:false,
    });
    assert.equal(event.health.streaming, 63);
    assert.equal(event.health.displayed, 64);
    assert.equal(event.health.missing.length, 63);
    assert.ok(!event.health.missing.includes('voice-1'));
    return true;
  });
});

test('each playback condition is required and a later recovery cannot override a stop', async t => {
  const { page, store, studio, sessions } = fixture(t);
  const h = window.__headroom;
  const live = { frames:512 };
  store.live = 'on';
  studio.liveStats = () => live;
  Object.assign(h, { complete:true, liveInput:true, trackInput:true });
  await awaitPlayback(page);
  for (const [object, key, bad] of [
    [store, 'playing', false], [store, 'live', 'off'], [live, 'frames', 0],
    [h, 'complete', false], [h, 'liveInput', false], [h, 'trackInput', false],
  ]) {
    const saved = object[key];
    object[key] = bad;
    await assert.rejects(awaitPlayback(page), /Playback incomplete/);
    object[key] = saved;
  }
  studio.stopDevice(sessions[0], 'admission failed');
  sessions[0].info.status = 'streaming';
  await assert.rejects(awaitPlayback(page), /Playback incomplete .*admission failed/);
});

test('a stale display must catch up on the very next publication', async t => {
  const { page, store, publish, listeners } = fixture(t);
  for (const device of store.devices.slice(53)) device.status = 'starved';
  page.onWait = publish;
  await assertHealthy(page, 'MIX', 64);
  assert.equal(listeners.size, 0);
  store.devices[0].status = 'starved';
  page.onWait = () => {
    for (const listener of listeners) listener();
    publish(); // A second publication cannot hide the first mismatch.
  };
  await assert.rejects(assertHealthy(page, 'MIX', 64), /MIX UI publication/);
});

test('53 actual streaming sessions fail immediately even with a healthy display', async t => {
  const { page, sessions, listeners } = fixture(t);
  for (const session of sessions.slice(53)) session.info.status = 'starved';
  page.onWait = () => assert.fail('The engine must be checked synchronously');
  await assert.rejects(assertHealthy(page, 'ARRANGE', 64), /ARRANGE engine .*"streaming":53/);
  assert.equal(listeners.size, 0);
});

test('missing publication and recovered processor stops both fail', async t => {
  const { page, store, studio, sessions, publish } = fixture(t);
  store.devices[0].status = 'starved';
  await assert.rejects(assertHealthy(page, 'MIX', 64), /missing UI publication/);
  studio.stopDevice(sessions[0], 'refused');
  sessions[0].info.status = 'streaming';
  publish();
  await assert.rejects(assertHealthy(page, 'MIX', 64), /MIX engine .*refused/);
});

test('discarded replies and pre-edit audio cannot complete a new interval', async t => {
  const { page, studio, sessions } = fixture(t);
  const master = sessions.at(-1);
  const reply = (session, t0, owned) => studio.onBlock(session, { t0, owned, pcm:Float32Array.of(0.5, 0.5) });
  studio.sendRender(master, { t0:0, playing:true, input:Float32Array.of(4.5, 0) });
  for (const session of sessions) reply(session, 0, session !== master);
  assert.equal(window.__headroom.complete, false);
  reply(master, 0, true);
  assert.equal(window.__headroom.complete, true);
  for (const session of sessions) reply(session, 512, session !== sessions[5]);
  await assert.rejects(assertProgress(page, 'MIX', 512), /missing accepted interval .*voice-5/);
  reply(sessions[5], 512, true);
  await assertProgress(page, 'MIX', 512);
});
