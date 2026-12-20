// Run only after building this local, trusted guest. The SDK's in-process
// harness and the original device core both render to memory, with no audio I/O.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createTestGuest } from '@napplet/wasm/testing';

const bytes = new Uint8Array(await readFile(new URL('../dist/app.wasm', import.meta.url)));
// Bundle the real TypeScript reference. Its dependencies use TS parameter
// properties that Node's strip-only loader cannot import directly.
const { outputFiles } = await build({
  stdin: {
    resolveDir: import.meta.dirname,
    contents: `
      export { definition } from '../../acid/src/device.ts';
      export { createDeviceCore } from '../../../packages/device/src/core.ts';
      export { harness, harnessOver, runChecks } from '../../../packages/device/src/conformance.ts';
      export { paramFromUnit, unitFromParam } from '../../../packages/protocol/src/index.ts';
    `,
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { definition, createDeviceCore, harness, harnessOver, runChecks, paramFromUnit, unitFromParam } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const peer = 'instrument-host';
const channelId = 'c0';
const opened = { type: 'inc.channel.opened', channelId, peer };
const event = (payload) => ({ type: 'inc.channel.event', channelId, sender: peer, payload });

async function mount(t, domains = ['inc']) {
  const messages = [];
  let frame, ui;
  let requested = false;
  const guest = await createTestGuest({
    bytes, domains, surface: 'rgba8', width: 320, height: 120,
    onMessage: (msg) => messages.push(structuredClone(msg)),
    onRequestFrame: () => { requested = true; },
    onUi: (model) => { ui = model; },
    onPresent: (rgba, width, height) => { frame = { rgba: rgba.slice(), width, height }; },
  });
  t.after(() => guest.close());
  function take() {
    assert.equal(messages.length, 1, 'expected exactly one INC reply');
    const message = messages.shift();
    assert.equal(message.type, 'inc.channel.emit');
    assert.equal(message.channelId, channelId);
    return message.payload;
  }
  function draw(time = 0) {
    assert.ok(requested, 'guest requested a frame');
    requested = false;
    frame = undefined;
    guest.input({ type: 'frame', time });
    assert.ok(frame, 'guest presented a frame');
    return frame;
  }
  return { guest, messages, draw, take, ui, wantsFrame: () => requested };
}

test('the compiled module passes the same wubl conformance checks as Acid', async (t) => {
  // runChecks drives a synchronous transport. Count its fresh instances in
  // the reference run and boot that many asynchronous test guests up front.
  let count = 0;
  const reference = runChecks(definition, () => { count++; return harness(definition); });
  assert.deepEqual(reference.checks.filter((c) => !c.ok), []);
  const runs = await Promise.all(Array.from({ length: count }, async () => {
    const out = [];
    const guest = await createTestGuest({
      bytes, domains: ['inc'], surface: 'rgba8',
      onMessage: (msg) => {
        assert.equal(msg.type, 'inc.channel.emit');
        assert.equal(msg.channelId, channelId);
        out.push(msg.payload);
      },
    });
    t.after(() => guest.close());
    guest.send(opened);
    return () => harnessOver(out, (payload) => guest.send(event(payload)));
  }));
  const result = runChecks(definition, () => runs.pop()());
  assert.deepEqual(result.checks.filter((c) => !c.ok), []);
  assert.equal(runs.length, 0);
  t.diagnostic(`${result.checks.length} wubl device checks per implementation`);
});

test('Acid announces on one INC channel, checks its peer and releases the session on closure', async (t) => {
  const { guest, messages, take } = await mount(t);
  const original = createDeviceCore(definition, () => {});
  assert.deepEqual(messages, []); // no shell handshake or absent theme query
  guest.send(opened);
  assert.deepEqual(take(), { ...original.hello, name: 'acid wasm' });
  guest.send({ ...opened, channelId: 'other' });
  assert.deepEqual(messages.shift(), { type: 'inc.channel.close', channelId: 'other' });
  const get = event({ type: 'state.get', id: 'check' });
  guest.send({ ...get, sender: 'other-peer' });
  guest.send({ ...get, channelId: 'other' });
  assert.deepEqual(messages, []);
  guest.send(event({ type: 'state.set', state: { params: { cutoff: 2000 } } }));
  guest.send(get);
  assert.equal(take().state.params.cutoff, 2000);
  guest.send({ type: 'inc.channel.closed', channelId, reason: 'peer destroyed' });
  guest.send(get);
  assert.deepEqual(messages, []);
  guest.send({ ...opened, channelId: 'replacement' });
  assert.equal(messages.shift().payload.type, 'hello');
  guest.send(get); // late request on the original channel
  assert.deepEqual(messages, []);
  guest.send({ ...get, channelId: 'replacement' });
  assert.equal(messages.shift().payload.state.params.cutoff, 420);
});

test('invalid configurations and render sizes leave the guest usable', async (t) => {
  const { guest, take, messages } = await mount(t);
  guest.send(opened);
  take();
  const configure = { type: 'configure', protocol: '0.6.0', channels: 2, sampleRate: 48000, blockFrames: 128, encoding: 'f32' };
  const render = { type: 'render', t0: 0, frames: 128, events: [{ kind: 'on', note: 42, t: 0, vel: 1 }] };
  for (const invalid of [{ channels: 1 }, { sampleRate: 0 }, { encoding: 'unknown' }]) {
    guest.send(event({ ...configure, ...invalid }));
    assert.equal(take().type, 'fault');
  }
  guest.send(event(render));
  assert.deepEqual(messages, []);
  guest.send(event(configure));
  assert.equal(take().type, 'ready');
  for (const frames of [-1, 0, 0.5, 8193, Number.MAX_SAFE_INTEGER]) {
    guest.send(event({ ...render, frames }));
  }
  assert.deepEqual(messages, []);
  guest.send(event({ ...render, events: [] }));
  assert.deepEqual(take().pcm, new Float32Array(256)); // rejected note-ons had no effect
  guest.send(event(render));
  assert.ok(take().pcm.some((x) => Math.abs(x) > 0.01));
});

function score(origin) {
  const events = [];
  const param = (t, id, value) => events.push({ t, kind: 'param', id, value });
  const fx = (t, note, id, value) => events.push({ t, kind: 'fx', note, id, value });
  const on = (t, note, vel) => events.push({ t, kind: 'on', note, vel });
  const off = (t, note) => events.push({ t, kind: 'off', note });
  on(17, 40, 0.4);
  on(419, 52, 1);
  off(533, 52); // slide back to the held note
  off(1100, 40);
  fx(1199, 48, 'slide', 1); // re-open during release
  fx(1199, 48, 'accent', 0.9);
  on(1199, 48, 0.3);
  off(1789, 48);
  for (const [id, value] of Object.entries({
    cutoff: 7800, reso: 1, envmod: 0.9, decay: 30, wave: 1, slide: 180,
    accent: 1, tune: 4, drive: 0.95, poles: 1, level: 1,
  })) param(4154, id, value);
  fx(4219, 36, 'slide', 1); // retrigger from idle at the old pitch
  on(4219, 36, 0.5);
  fx(4803, 38, 'accent', 1); // FX for a different note must not leak
  on(4803, 42, 0.3);
  off(4909, 36);
  off(5311, 42);
  param(7177, 'cutoff', 60);
  param(7177, 'poles', 0);
  for (let note = 30; note < 48; note++) on(7200 + note, note, 0.95);
  for (let note = 47; note >= 30; note--) off(7500 - note, note);
  on(7921, 33, 1);
  events.push({ t: 10333, kind: 'panic' });
  return events.map((e) => ({ ...e, t: origin + e.t }));
}

test('compiled Acid matches the original at sample offsets, in both filter modes and PCM encodings', async (t) => {
  const { guest, take } = await mount(t);
  guest.send(opened);
  take();
  let peakError = 0;
  let samples = 0;
  for (const [sampleRate, blockFrames, encoding] of [
    [44100, 128, 'f32'], [48000, 512, 'f32'], [96000, 8192, 'f32'], [48000, 257, 'i16b64'],
  ]) {
    const replies = [];
    const reference = createDeviceCore(definition, (msg) => replies.push(msg));
    const send = (payload) => {
      reference.handle(payload);
      guest.send(event(payload));
    };
    send({ type: 'state.set', state: { params: Object.fromEntries(definition.params.map((p) => [p.id, p.default])) } });
    send({ type: 'configure', protocol: reference.hello.protocol, channels: 2, sampleRate, blockFrames, encoding });
    assert.deepEqual(take(), replies.shift());
    const origin = 2 ** 32 + 15;
    const timeline = score(origin);
    let signal = 0;
    for (let t0 = origin; t0 < origin + 11200; t0 += blockFrames) {
      const events = timeline.filter(({ t }) => t >= t0 && t < t0 + blockFrames);
      send({ type: 'render', t0, frames: blockFrames, events, bpm: 124, playing: true, offline: true });
      const expected = replies.shift();
      const actual = take();
      assert.equal(actual.type, 'block');
      assert.equal(actual.t0, t0);
      assert.equal(actual.frames, blockFrames);
      if (encoding === 'i16b64') {
        assert.equal(actual.pcm, expected.pcm);
        continue;
      }
      assert.ok(actual.pcm instanceof Float32Array);
      assert.equal(actual.pcm.length, 2 * blockFrames);
      for (let i = 0; i < actual.pcm.length; i++) {
        const sample = actual.pcm[i];
        assert.ok(Number.isFinite(sample) && Math.abs(sample) <= 1);
        const t = t0 - origin + (i >> 1);
        if (t < 17 || t >= 10333) assert.equal(sample, 0, 'silence outside gate');
        peakError = Math.max(peakError, Math.abs(sample - expected.pcm[i]));
        signal = Math.max(signal, Math.abs(sample));
        samples++;
      }
    }
    if (encoding === 'f32') assert.ok(signal > 0.1);
    send({ type: 'state.get', id: 'after-render' });
    assert.deepEqual(take(), replies.shift());
  }
  t.diagnostic(`${samples} f32 samples, max absolute error ${peakError}`);
  assert.ok(peakError <= 1e-6);
});

// A single seeded stream drives block lengths, automation and notes across
// all sample rates. Sort stably so each note's effects precede its attack.
function stressEvents(t0, frames, random) {
  const events = [];
  for (let i = 0; i < 6; i++) {
    const at = t0 + Math.floor(random() * frames);
    const choice = random();
    const note = 24 + Math.floor(random() * 48);
    if (choice < 0.37) {
      const p = definition.params[Math.floor(random() * definition.params.length)];
      const v = p.min + random() * (p.max - p.min);
      events.push({ t: at, kind: 'param', id: p.id, value: p.step || p.options ? Math.round(v) : v });
    } else if (choice < 0.66) {
      if (random() < 0.5) events.push({ t: at, kind: 'fx', id: 'slide', note, value: 1 });
      if (random() < 0.5) events.push({ t: at, kind: 'fx', id: 'accent', note, value: random() });
      events.push({ t: at, kind: 'on', note, vel: random() });
    } else if (choice < 0.98) events.push({ t: at, kind: 'off', note });
    else events.push({ t: at, kind: 'panic' });
  }
  return events.sort((a, b) => a.t - b.t);
}

test('seeded note and automation stress stays within 1e-6 of the original', async (t) => {
  let seed = 12345678;
  const random = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 2 ** 32;
  };
  let samples = 0;
  let peakError = 0;
  for (const sampleRate of [32000, 44100, 48000, 88200, 96000, 192000]) {
    const { guest, take } = await mount(t);
    guest.send(opened);
    take();
    let expected;
    const reference = createDeviceCore(definition, (reply) => { expected = reply; });
    const send = (payload) => {
      reference.handle(payload);
      guest.send(event(payload));
      const actual = take();
      assert.equal(actual.type, expected.type);
      return actual;
    };
    send({ type: 'configure', protocol: reference.hello.protocol, channels: 2, sampleRate, blockFrames: 512, encoding: 'f32' });
    // Exercise integer frame counters far above the 32-bit range.
    let t0 = Number.MAX_SAFE_INTEGER - 100_000_000;
    for (let block = 0; block < 1200; block++) {
      const frames = 1 + Math.floor(random() * 1300);
      const events = stressEvents(t0, frames, random);
      const actual = send({ type: 'render', t0, frames, events, bpm: 120, playing: true });
      assert.equal(actual.t0, t0);
      assert.equal(actual.pcm.length, frames * 2);
      for (let i = 0; i < actual.pcm.length; i++) {
        peakError = Math.max(peakError, Math.abs(actual.pcm[i] - expected.pcm[i]));
      }
      assert.ok(peakError <= 1e-6, `at ${sampleRate} Hz, block ${block}, peak error ${peakError}`);
      samples += actual.pcm.length;
      t0 += frames;
    }
  }
  t.diagnostic(`7,200 variable blocks, ${samples} f32 samples, max absolute error ${peakError}`);
});

test('a sustained passage renders identically across block boundaries and transport clocks', async (t) => {
  const { guest, take } = await mount(t);
  guest.send(opened);
  take();
  const frames = 48_000 * 8;
  const notes = Array.from({ length: 64 }, (_, step) => ({
    t: step * 6000 + 1, kind: 'on', note: 28 + (step * 5) % 29, vel: (step % 4 + 1) / 4,
  }));
  const patch = { cutoff: 300, slide: 180, reso: 0.9, envmod: 0.8, drive: 0.81 };
  function render(size, origin, offline) {
    guest.send(event({ type: 'state.set', state: { params: patch } }));
    guest.send(event({ type: 'configure', protocol: '0.6.0', channels: 2, sampleRate: 48000, blockFrames: size, encoding: 'f32' }));
    assert.equal(take().type, 'ready');
    const result = new Float32Array(frames * 2);
    for (let t = 0; t < frames; t += size) {
      const n = Math.min(size, frames - t);
      const events = notes.filter((e) => e.t >= t && e.t < t + n).map((e) => ({ ...e, t: origin + e.t }));
      guest.send(event({ type: 'render', t0: t + origin, frames: n, events, bpm: 120, playing: true, ...(offline ? { offline } : {}) }));
      result.set(take().pcm, t * 2);
    }
    return result;
  }
  const live = render(128, 0, false);
  const offline = render(997, 2 ** 32, true);
  assert.ok(live.some((x) => Math.abs(x) > 0.1));
  assert.equal(live.findIndex((x, i) => !Number.isFinite(x) || x !== offline[i]), -1);
});

test('the filter surface sleeps when idle and animates a note for 250 ms', async (t) => {
  const { guest, draw, ui, take, wantsFrame } = await mount(t);
  assert.equal(ui.cursor, 'crosshair');
  assert.match(ui.label, /cutoff.*resonance/i);
  guest.send(opened);
  take();
  guest.send(event({ type: 'configure', channels: 2, sampleRate: 48000, blockFrames: 512, encoding: 'f32' }));
  take();
  const idle = draw().rgba;
  assert.equal(wantsFrame(), false);
  guest.send(event({ type: 'render', t0: 0, frames: 512, events: [{ kind: 'on', t: 0, note: 40, vel: 1 }] }));
  take();
  const lit = draw(16).rgba;
  const green = (rgba) => rgba[(10 * 320 + 310) * 4 + 1];
  assert.ok(green(lit) > green(idle));
  assert.equal(green(draw(266).rgba), green(idle));
  assert.equal(wantsFrame(), false);
});

test('filter gestures use physical coordinates and leave parameter scheduling to the shell', async (t) => {
  const { guest, messages, take, draw } = await mount(t);
  guest.send(opened);
  take();
  const first = draw();
  assert.deepEqual(Array.from(first.rgba.slice(0, 4)), [11, 13, 8, 255]);
  const cutoff = definition.params.find((p) => p.id === 'cutoff');
  for (const width of [160, 320, 640, 1920]) {
    const height = width * 3 / 8;
    guest.input({ type: 'resize', width, height, scale: 2, time: 4 });
    const resized = draw(5);
    assert.equal(resized.width, Math.min(1280, width));
    assert.equal(resized.height, Math.min(480, height));
    const move = { type: 'pointermove', x: width * 0.6, y: height * 0.25, pointerId: 1, time: 7 };
    guest.input({ type: 'pointerdown', x: width * 0.5, y: height * 0.5, pointerId: 1, time: 6 });
    guest.input({ ...move, pointerId: 2 });
    assert.deepEqual(messages, []);
    guest.input(move);
    const [cut, res] = messages.splice(0).map((m) => m.payload);
    assert.equal(cut.type, 'param');
    assert.equal(cut.id, 'cutoff');
    assert.ok(Math.abs(cut.value - paramFromUnit(cutoff, unitFromParam(cutoff, 420) + 0.1)) < 1e-9);
    assert.deepEqual(res, { type: 'param', id: 'reso', value: 0.95 });
    guest.input({ type: 'pointercancel', pointerId: 1, time: 8 });
    guest.input({ ...move, time: 9 });
    assert.deepEqual(messages, []);
    guest.send(event({ type: 'state.get', id: 'before-host-echo' }));
    assert.equal(take().state.params.cutoff, 420);
  }
});

test('optional theme supports the initial result and a later push', async (t) => {
  const { guest, messages, draw } = await mount(t, ['inc', 'theme']);
  const request = messages.shift();
  assert.equal(request.type, 'theme.get');
  const theme = { colors: { background: '#ffffff', primary: '#5630ff', text: '#111111' } };
  guest.send({ type: 'theme.get.result', id: request.id, theme });
  assert.deepEqual(Array.from(draw().rgba.slice(0, 4)), [255, 255, 255, 255]);
  theme.colors.background = '#0a0a0c';
  guest.send({ type: 'theme.changed', theme });
  assert.deepEqual(Array.from(draw(20).rgba.slice(0, 4)), [10, 10, 12, 255]);
});

test('a late theme query cannot revert a newer pushed palette', async (t) => {
  const { guest, messages, draw } = await mount(t, ['inc', 'theme']);
  const { id } = messages.shift();
  const colors = { background: '#112233', primary: '#5630ff', text: '#ffffff' };
  guest.send({ type: 'theme.changed', theme: { colors } });
  guest.send({ type: 'theme.get.result', id, theme: { colors: { ...colors, background: '#fffafa' } } });
  assert.deepEqual(Array.from(draw().rgba.slice(0, 4)), [17, 34, 51, 255]);
});
