import assert from 'node:assert/strict';
import test from 'node:test';
import { handshake } from './binding-check.mjs';
import { clip, pass } from './kernels.mjs';
import { run, source, verifyPCM } from './probe.mjs';
import { checkProbe, fixture } from './studio.mjs';

const hash = 'a'.repeat(64);
const task = (kind = 'transport') => ({
  task:kind, count:1, warm:32, blocks:375, round:1, directFirst:true, arm:'I', series:kind, artifact:{ sha256:hash },
  fixture:{ options:{ hash }, projection:'iframe' },
});

// Simulate the public handle, including genuine structured-clone detachments.
// No real browser, project or benchmark timing is involved.
function device(options = {}) {
  const handles = [], host = { mount:async () => {
    let report;
    const handle = {
      hash, projection:'iframe', protocol:'flow', closed:false,
      onClosed(cb) { if (options.disconnected) cb('guest disconnected'); },
      onMessage(cb) {
        report = cb;
        const hello = { type:'hello', role:'effect', encodings:['f32'], transport:'flow' };
        cb(options.hello ?? hello);
        if (options.duplicate) cb(hello);
      },
      close() { handle.closed = true; },
      send(value, handoff) {
        if (value.type === 'configure') return report(options.ready ?? { type:'ready' });
        assert.equal(handoff,true);
        const block = options.borrow ? value : structuredClone(value,{ transfer:[value.input.buffer] });
        const { frames, t0, input, events } = block;
        const pcm = options.buffer ?? new Float32Array(input.length);
        if (events.length) pcm.set(input.map(n => n*events[0].value));
        else (options.kernel ?? pass)(pcm,0,frames,block);
        const reply = { type:'block', frames, t0, pcm };
        report(options.rewrite ? options.rewrite(reply) : reply);
      },
      ...options.overrides,
    };
    handles.push(handle);
    return handle;
  } };
  return { handles, host };
}

test('the stereo oracle rejects changed offsets, NaN, wrong lengths and incorrect gain', () => {
  const input = source(3), out = new Float32Array(input.length);
  for (const [kind, kernel] of [['transport',pass],['dsp',clip]]) {
    kernel(out, 0, 512, { input });
    verifyPCM(out, kind, 3);
    assert.throws(() => verifyPCM(out, kind, 4));
    out[777] = NaN;
    assert.throws(() => verifyPCM(out, kind, 3));
  }
  verifyPCM(input.map(x => x*0.5), 'restricted', 3);
  assert.throws(() => verifyPCM(input, 'restricted', 3));
  assert.throws(() => verifyPCM(input.subarray(1),'transport',3));
});

test('direct and projected batches retain and verify PCM after timing, with lossless donation counts', async () => {
  for (const directFirst of [true,false]) {
    const { host, handles } = device({kernel:clip});
    const spec = { ...task('dsp'), directFirst, round:directFirst ? 1 : 2 };
    const row = { ...spec, ...await run(spec,host) };
    checkProbe(row);
    assert.deepEqual(row.observations.map(o => o.direct), [directFirst,!directFirst]);
    assert.deepEqual(row.observations.map(o => o.detached[0]), directFirst ? [0,375] : [375,0]);
    assert.equal(row.observations[0].pcm,row.observations[1].pcm);
    assert.ok(handles.every(h => h.closed));
    const rewrite = fields => row.observations.map(o => ({ ...o,...fields }));
    assert.throws(() => checkProbe({ ...row,observations:rewrite({ pcm:hash }) }), /PCM differs/);
    assert.throws(() => checkProbe({ ...row,observations:rewrite({ elapsedMs:0.0001 }) }), /Missing batch time/);
    assert.throws(() => checkProbe({ ...row,warm:0 }), /Wrong workload/);
    assert.throws(() => checkProbe({ ...row,count:2 }), /Wrong guest count/);
    row.observations[0].batchMs[0] = 1501;
    assert.throws(() => checkProbe(row), /Response limit/);
    row.allReadyMs = 8001;
    assert.throws(() => checkProbe(row), /Introduction limit/);
  }
});

test('a packed control must leave the input live and use the exact same guest as the native transfer', async () => {
  const spec = task();
  const result = await run(spec, device({ borrow:true }).host);
  const row = { ...spec, ...result };
  assert.throws(() => checkProbe(row), /Ownership mismatch/);
  checkProbe({ ...row, series:'packed' });
  assert.throws(() => checkProbe({ ...row, arm:'A' }), /Wrong binding/);
  row.mounts[0].transport = 'inc';
  checkProbe({ ...row, arm:'A' });
});

test('strict HTML, metered Wasm and pinned Wasm receive the same gain, rate, stereo data and digest', async () => {
  for (const arm of ['D','E','I','W']) {
    const binary = 'EW'.includes(arm);
    const guest = await fixture({ arm,series:'restricted' });
    assert.equal(Object.hasOwn(guest.options,'applicationPin'),false);
    if (binary) {
      const pinned = await fixture({ arm,series:'pinned' });
      assert.equal(pinned.options.applicationPin, guest.artifact.sha256);
      assert.equal(pinned.source,guest.source);
    }
    const overrides = { hash:guest.options.hash, projection:guest.projection };
    const spec = { ...task('restricted'), count:16, warm:4, blocks:32, arm, artifact:guest.artifact, fixture:guest };
    const row = { ...spec, ...await run(spec,device({ overrides }).host) };
    checkProbe(row);
    assert.deepEqual(row.observations[0].detached,Array(16).fill(32));
  }
  await assert.rejects(fixture({ arm:'I',series:'pinned' }),/reviewed binary/);
});

test('disconnect, duplicate, malformed and stale replies cannot satisfy a batch', async () => {
  const failures = [
    [{disconnected:true},/disconnected/],
    [{hello:{type:'fault'}},/Guest fault/],
    [{hello:{type:'wrong'}},/Bad hello/],
    [{duplicate:true},/Unexpected guest reply/],
    [{ready:{type:'wrong'}},/Configuration failed/],
    [{overrides:{hash:'wrong'}},/Wrong guest digest/],
    [{overrides:{protocol:'wrong'}},/Wrong binding/],
    [{rewrite:r => ({...r,t0:999})},/Wrong interval/],
    [{rewrite:r => ({...r,pcm:r.pcm.subarray(4)})},/Wrong PCM/],
    [{rewrite:r => ({...r,pcm:r.pcm.fill(Infinity)})},/Wrong PCM level/],
    [{rewrite:r => ({...r,pcm:r.pcm.fill(-4.001)})},/Wrong PCM level/],
    [{buffer:new Float32Array(1024)},/Aliased output/],
  ];
  for (const [options,pattern] of failures) {
    const { host, handles } = device(options);
    await assert.rejects(run(task(),host),pattern);
    assert.ok(handles.every(h => h.closed));
  }
});

test('a late sibling mount is retired after the first rejection', async () => {
  const pending = Promise.withResolvers();
  let called = 0, closed = false;
  const host = { mount() {
    return called++ === 0 ? Promise.reject(Error('first failed')) : pending.promise;
  } };
  await assert.rejects(run({ ...task(), count:2 },host),/first failed/);
  pending.resolve({ close() { closed = true; } });
  await pending.promise;
  assert.ok(closed);
});

test('the single-frame preflight checks projection and clears the handle when a guest fails', async t => {
  const guest = task().fixture;
  let active;
  globalThis.document = { body:{} };
  globalThis.window = { TestHost:{ DeviceHost:class {
    mount() { return active.host.mount(); }
  } } };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  active = device();
  assert.deepEqual(await handshake(guest), { transport:'flow',pcm:[0.75,-0.5],moved:true });
  active = device({ hello:{type:'fault'} });
  await assert.rejects(handshake(guest), /Unexpected message/);
  active = device({ overrides:{projection:'wasm'} });
  await assert.rejects(handshake(guest), /Wrong mount/);
  assert.ok(active.handles[0].closed);
});
