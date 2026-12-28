import assert from 'node:assert/strict';
import test from 'node:test';
import { assertHealthy, assertProgress, awaitPlayback, checkStartup, observeHeadroom } from './fixtures/headroom.mjs';
import { awaitProcessorReadiness, verifyProcessorPlayback } from './fixtures/processor-readiness.mjs';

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

function processors(t) {
  const f = fixture(t);
  const { sessions, studio, publish } = f;
  for (const [i, session] of sessions.entries()) {
    session.info.track = Math.floor(i / 2);
    session.info.slot = i % 2;
  }
  Object.assign(studio, {
    audio:{ running:true }, audibleFrame:96000, horizonMs:40, host:{ pending:new Set() },
    placement:{ held:new Set(), selected:new Map() }, lastWatch:0,
  });
  publish();
  return f;
}

function postFailure(error) {
  const prefix = 'Processor readiness failed, post-failure sample ';
  assert.ok(error.message.startsWith(prefix));
  assert.ok(error.message.length < 4096);
  return JSON.parse(error.message.slice(prefix.length));
}

function liveProcessors(t, fault) {
  const { page, store, sessions, studio } = processors(t);
  // The animation-frame copy can still show the previous transport state.
  studio.scheduler.playing = false;
  store.playing = fault === 'interrupted';
  store.togglePlay = () => { studio.scheduler.playing = !studio.scheduler.playing; };
  page.evaluate = fn => fn();
  studio.quiet = { depth:0, until:1024 };
  const ctx = studio.audio.ctx = { currentTime:0, sampleRate:48000 };
  const send = studio.audio.send = () => true;
  const reply = studio.onBlock = session => { session.blocks++; return true; };
  studio.listen = async (seconds, track) => {
    assert.deepEqual([studio.scheduler.playing, seconds, track], [true, 2, null]);
    if (fault === 'rejected') throw Error('Mixer rejected the capture');
    const pcm = new Float32Array(2 * 96000);
    // The first complete row falls in load quiet and must never qualify.
    for (const t0 of [512, 1024]) {
      for (const session of sessions) {
        if (fault === 'partial' && t0 === 1024 && session === sessions[0]) continue;
        studio.onBlock(session, { t0 });
      }
      for (let ring = 0; ring < 32; ring++) {
        if (fault === 'late' && t0 === 1024 && ring === 31) ctx.currentTime = 1536 / 48000;
        studio.audio.send({ t:'blk', t0, track:ring });
      }
      pcm[(fault === 'unrelated' ? 1536 : t0) * 2] = 0.125;
    }
    if (fault === 'quiet') studio.audio.send({ t:'quiet', until:1536 });
    if (fault === 'replaced') studio.devices.set(sessions[0].info.instanceId, { ...sessions[0] });
    if (fault === 'interrupted') studio.scheduler.playing = false;
    return { frame:0, pcm, missingFrames:fault === 'missing' ? 128 : 0 };
  };
  return { page, restored:() => !studio.scheduler.playing && studio.audio.send === send && studio.onBlock === reply };
}

test('the processor check releases its observers without relying on the published Play button', async t => {
  const { page, restored } = liveProcessors(t, 'rejected');
  await assert.rejects(verifyProcessorPlayback(page), /Mixer rejected/);
  assert.ok(restored());
  const interrupted = liveProcessors(t, 'interrupted');
  await assert.rejects(verifyProcessorPlayback(interrupted.page), /stopped during capture/);
  assert.ok(interrupted.restored());
});

for (const fault of ['late', 'partial', 'unrelated', 'quiet', 'missing', 'replaced', null]) {
  test('streaming processor playback requires a shared, audible interval · ' + (fault ?? 'complete'), async t => {
    const { page, restored } = liveProcessors(t, fault);
    await awaitProcessorReadiness(page);
    if (fault) await assert.rejects(verifyProcessorPlayback(page), /Incomplete processor playback/);
    else assert.equal((await verifyProcessorPlayback(page)).complete, 1);
    assert.ok(restored());
  });
}

test('processor readiness uses the original published predicate and samples nothing on success', async t => {
  const { page, store, sessions } = processors(t);
  sessions[0].info.status = 'starved';
  page.evaluate = () => assert.fail('Unexpected diagnostic');
  page.waitForFunction = (predicate, arg, options) => {
    assert.equal(arg, undefined);
    assert.deepEqual(options, { timeout:8000 });
    const last = store.devices.pop();
    assert.equal(predicate(), false);
    store.devices.push(last);
    last.status = 'loading';
    assert.equal(predicate(), false);
    last.status = 'streaming';
    assert.equal(predicate(), true);
  };
  await awaitProcessorReadiness(page);
});

test('processor failure samples both views, real block ages, worker placement and strict retention', async t => {
  const { page, studio, store, sessions } = processors(t);
  const start = Math.round(performance.now());
  const session = sessions[5];
  const id = session.info.instanceId;
  Object.assign(session, {
    blocks:9, outstanding:3, sinkOutstanding:1, lastReply:start - 20, lastBlockAt:start - 300,
    handle:{ processingWorkerHash:'secret' },
  });
  session.info.status = 'starved';
  session.info.error = 'private failure';
  sessions[6].info.status = 'private state';
  store.devices[8].status = 'loading';
  studio.lastWatch = start - 9;
  studio.placement.held.add(id);
  studio.placement.selected.set('private id', {});
  studio.mounting.set(id, 1);
  studio.jobs.set(1, { t0:47488, frames:512 });
  studio.jobs.set(2, { t0:47487, frames:512 });
  studio.jobs.set(3, { t0:96000, frames:512 });
  const timeout = Error('Readiness timeout');
  page.waitForFunction = () => { throw timeout; };
  await assert.rejects(awaitProcessorReadiness(page), error => {
    assert.equal(error.cause, timeout);
    assert.doesNotMatch(error.message, /voice-|secret|private|poly|fx-squash/);
    const s = postFailure(error);
    assert.deepEqual(s.engine, { total:64, sampled:64, streaming:62, starved:1, other:1 });
    assert.deepEqual(s.published, { total:64, sampled:64, streaming:63, loading:1 });
    assert.deepEqual(s.placement, { held:1, selected:1 });
    assert.equal(s.mounting, 1);
    assert.equal(s.clock.audible, 96000);
    assert.equal(s.clock.frontier, 512);
    assert.deepEqual(s.jobs, { total:3, sampled:3, firstT0:47487, lastT0:96000,
      endedBeforeAudible:2, retentionCutoff:48000, endedBeforeCutoff:1 });
    const elapsed = s.pageNowMs - start;
    assert.equal(s.lastWatchAgeMs, elapsed + 9);
    assert.deepEqual(s.slots[5], [2,1,s.states.indexOf('starved'),s.states.indexOf('streaming'),
      1,9,3,1,elapsed + 20,elapsed + 300,1,1,1]);
    assert.equal(s.slots[0][s.columns.indexOf('lastBlockAgeMs')], null);
    return true;
  });
  assert.equal(studio.jobs.size, 3);
  assert.equal(session.info.status, 'starved');
  assert.equal(session.outstanding, 3);
});

test('a stopped processor still fails immediately even if the late sample sees recovery', async t => {
  const { page, store, publish } = processors(t);
  const failed = store.devices[2];
  failed.status = 'stopped';
  failed.error = 'original reason';
  const read = page.evaluate;
  page.evaluate = fn => { publish(); return read(fn); };
  await assert.rejects(awaitProcessorReadiness(page), error => {
    assert.equal(error.cause.message, 'poly stopped original reason');
    assert.doesNotMatch(error.message, /original reason/);
    const sample = postFailure(error);
    assert.equal(sample.published.streaming, 64);
    assert.equal(sample.lastWatchAgeMs, null);
    assert.equal(sample.jobs.firstT0, null);
    return true;
  });
});

test('processor diagnostics cap rows and job scans and mark missing views explicitly', async t => {
  const { page, store, studio, sessions } = processors(t);
  store.devices.shift();
  studio.devices.delete(sessions[1].info.instanceId);
  sessions.push(sessions[1]);
  studio.horizonLock = 50;
  for (let i = 0; i <= 4096; i++) studio.jobs.set(i, { t0:i * 512, frames:512 });
  await assert.rejects(awaitProcessorReadiness(page), error => {
    assert.equal(error.cause.message, 'Condition unmet');
    const sample = postFailure(error);
    assert.equal(sample.engine.total, 65);
    assert.equal(sample.published.total, 63);
    assert.equal(sample.slots.length, 64);
    assert.equal(sample.slots[0][sample.columns.indexOf('published')], null);
    assert.equal(sample.slots[1][sample.columns.indexOf('blocks')], null);
    assert.equal(sample.clock.horizonMs, 50);
    assert.equal(sample.jobs.total, 4097);
    assert.equal(sample.jobs.sampled, 4096);
    assert.equal(sample.jobs.lastT0, 4095 * 512);
    return true;
  });
});

test('a closed or unresponsive diagnostic page cannot replace the readiness error', async t => {
  t.mock.timers.enable({ apis:['setTimeout'] });
  const cause = Error('original wait failure');
  const waitForFunction = () => { throw cause; };
  const closed = () => Promise.reject(Error('page closed'));
  const stalled = () => new Promise(() => {});
  for (const evaluate of [closed, stalled]) {
    const pending = awaitProcessorReadiness({ waitForFunction, evaluate });
    if (evaluate === stalled) t.mock.timers.tick(750);
    await assert.rejects(pending, error => {
      assert.equal(error.cause, cause);
      const sample = postFailure(error);
      assert.equal(sample.unavailable, true);
      assert.equal(!!sample.timedOut, evaluate === stalled);
      return true;
    });
  }
});
