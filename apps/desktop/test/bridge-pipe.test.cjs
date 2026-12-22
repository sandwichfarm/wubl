const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { setImmediate: settle } = require('node:timers/promises');
const childProcess = require('node:child_process');

// Feed the real packet decoder piecewise. No native driver, child, or OS device is opened.
function packet(tag, body = Buffer.alloc(0)) {
  const header = Buffer.alloc(5);
  header.writeUInt32LE(1 + body.length);
  header[4] = tag;
  return Buffer.concat([header, body]);
}

function audioChild(t) {
  const writes = [];
  const stdin = Object.assign(new EventEmitter(), {
    writableLength: 0, write: bytes => writes.push(bytes), end: t.mock.fn(),
  });
  const stdout = new EventEmitter(), stderr = new EventEmitter();
  const reply = message => stdout.emit('data', packet(0, Buffer.from(JSON.stringify(message))));
  return {
    stdin, stdout, stderr, reply, writes, exitCode: null, signalCode: null, kill: t.mock.fn(),
    control: () => writes.map(data => JSON.parse(data.subarray(5).toString())),
    ready: () => reply({ t: 'ready', driver: 'simulated' }),
  };
}

function bridge(t) {
  const children = [];
  t.mock.method(childProcess, 'spawn', (binary, args) => {
    assert.equal(binary, 'fixture');
    assert.ok(args.includes('--test-clock'));
    const child = Object.assign(new EventEmitter(), audioChild(t), { args });
    children.push(child);
    return child;
  });
  const file = require.resolve('../bridge.cjs');
  t.after(() => { delete require.cache[file]; });
  const module = require(file);
  const events = [], log = [];
  const open = (options = {}) => {
    const audio = module.supervise('fixture', true, e => events.push(e), { log: line => log.push(line), ...options });
    t.after(() => audio.stop());
    return audio;
  };
  return { ...module, children, open, events, log };
}

test('live input reassembles a split float packet, measures both channels and owns its samples', async t => {
  const { open, children, events } = bridge(t);
  const audio = open(), [child] = children;
  child.ready();
  await audio.ready;
  const samples = new Float32Array(1024);
  samples[2] = 0.125;
  samples[1023] = -0.75;
  const bytes = packet(1, Buffer.from(samples.buffer));
  child.stdout.emit('data', bytes.subarray(0, 3));
  child.stdout.emit('data', bytes.subarray(3, 83));
  assert.deepEqual(events, []);
  child.stdout.emit('data', bytes.subarray(83));
  bytes.fill(0);
  assert.deepEqual(events, [{ t: 'live', data: samples, peak: 0.75 }]);
  audio.unmute();
  audio.send({ t: 'flush', extra: 'ignored' });
  assert.deepEqual(child.control(), [{ t: 'unmute' }, { t: 'flush' }]);
});

test('input opening and closing stay ordered across failed, mismatched and cancelled replies', async t => {
  const { open, children } = bridge(t);
  const audio = open(), [child] = children;
  child.ready();
  await audio.ready;
  const first = audio.input(true, 'input_1');
  const second = audio.input(false);
  await settle();
  assert.deepEqual(child.control(), [{ t: 'input', arm: true, device: 'input_1' }]);
  child.reply({ t: 'input', error: 'failed to open' });
  await assert.rejects(first, /failed to open/);
  await settle();
  assert.deepEqual(child.control()[1], { t: 'input', arm: false, device: null });
  child.reply({ t: 'input', active: false });
  await second;
  const mismatch = audio.input(true);
  await settle();
  child.reply({ t: 'input', active: false });
  await assert.rejects(mismatch, /Microphone unavailable/);
  const pending = audio.input(true);
  await settle();
  const release = audio.reservePush(true);
  audio.stop();
  await assert.rejects(pending, /Audio closed/);
  await assert.rejects(release, /Audio closed/);
  await assert.rejects(audio.input(false), /unavailable/);
  await assert.rejects(audio.reservePush(false), /Audio unavailable/);
  assert.equal(audio.restart(), false);
});

test('MIDI handoff reports refusal, wrong state and timeout without admitting a stale reply', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { open, children } = bridge(t);
  const audio = open(), [child] = children;
  child.ready();
  await audio.ready;
  const refused = audio.reservePush(true);
  child.reply({ t: 'reservePush', error: 'MIDI unavailable' });
  await assert.rejects(refused, /MIDI unavailable/);
  const wrong = audio.reservePush(true);
  child.reply({ t: 'reservePush', on: false });
  await assert.rejects(wrong, /handoff failed/);
  const lost = audio.reservePush(true);
  t.mock.timers.tick(5000);
  await assert.rejects(lost, /timed out/);
  const current = audio.reservePush(false);
  child.reply({ t: 'reservePush', on: true });
  child.reply({ t: 'reservePush', on: false });
  await current;
});

test('a late clock coalesces to the most recent deadline until acknowledgement', async t => {
  const { open, children, events } = bridge(t);
  const audio = open(), [child] = children;
  child.ready();
  await audio.ready;
  for (const frame of [512, 1024, 1536]) child.reply({ t: 'clock', frame });
  assert.deepEqual(events.map(e => e.frame), [512]);
  audio.acknowledge();
  assert.deepEqual(events.map(e => e.frame), [512, 1536]);
  audio.acknowledge();
  child.reply({ t: 'clock', frame: 2048 });
  assert.deepEqual(events.map(e => e.frame), [512, 1536, 2048]);
});

test('restarting at the simulated epoch before the first clock uses an aligned safety margin', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const { open, children, events } = bridge(t);
  const audio = open();
  children[0].ready();
  await audio.ready;
  assert.equal(audio.restart(), true);
  assert.deepEqual(children[1].args, ['--test-clock', '--start-frame', '5120']);
  children[1].ready();
  await settle();
  assert.equal(events.at(-1).frame, 5120);
});

for (const [label, bytes, reason] of [
  ['zero size', Buffer.alloc(4), /Invalid audio reply length/],
  ['oversized reply', Buffer.from([1, 32, 0, 0]), /Invalid audio reply length/],
  ['unknown packet', packet(9), /Unknown audio reply/],
  ['truncated live input', packet(1, Buffer.alloc(4095)), /Unknown audio reply/],
  ['corrupt JSON', packet(0, Buffer.from('{')), /JSON|property name/],
]) {
  test('an invalid pipe packet stops startup exactly once for ' + label, async t => {
    const { open, children, events } = bridge(t);
    const audio = open(), [child] = children;
    child.stdout.emit('data', bytes);
    child.emit('close', 1);
    await assert.rejects(audio.ready, reason);
    assert.equal(events.length, 1);
    assert.equal(events[0].t, 'error');
    assert.equal(child.kill.mock.callCount(), 1);
  });
}

test('startup timeout terminates the child and escalates only if it never exits', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { open, children, events } = bridge(t);
  const audio = open(), [child] = children;
  t.mock.timers.tick(10000);
  await assert.rejects(audio.ready, /startup timed out/);
  assert.equal(events.length, 1);
  assert.equal(child.kill.mock.callCount(), 1);
  t.mock.timers.tick(1000);
  assert.deepEqual(child.kill.mock.calls.map(c => c.arguments), [[], ['SIGKILL']]);
});

test('recovery records only the last stderr lines and ignores old clocks and late restart notices', async t => {
  const { open, children, log, events } = bridge(t);
  const audio = open(), [first] = children;
  first.ready();
  await audio.ready;
  const sink = t.mock.method(process.stderr, 'write', () => true);
  first.stderr.emit('data', Buffer.from('discard\none\ntwo\nthree\nfour\nfive\n'));
  sink.mock.restore();
  first.reply({ t: 'error', message: 'lost output' });
  assert.match(log[0], /lost output.*one \| two \| three \| four \| five/);
  assert.doesNotMatch(log[0], /discard/);
  const next = children[1];
  first.reply({ t: 'clock', frame: 9999 });
  next.ready();
  assert.equal(audio.restart(), true);
  children[2].ready();
  await settle();
  assert.deepEqual(events.map(e => e.t), ['restarting', 'restarting', 'restarted']);
  const current = children[2];
  current.reply({ t: 'output', output: { id: null } });
  current.reply({ t: 'output', output: { id: null, error: 'disabled' } });
  current.reply({ t: 'output', output: {
    id: 'alternate', name: 'Speaker', rate: 48000, channels: 2, muted: true, missing: true, error: 'gone', capture: 'test',
  } });
  assert.match(log.join('\n'), /none found.*silence/);
  assert.match(log.join('\n'), /disabled.*silence/);
  assert.match(log.join('\n'), /Speaker.*gone.*muted.*test/);
});

test('late PCM drops are metered, idle rings expire and a stalled control pipe fails closed', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const { engine, children, events } = bridge(t);
  const audio = engine('fixture', true, event => events.push(event));
  t.after(() => audio.stop());
  const [child] = children;
  child.ready();
  await audio.ready;
  const block = { t: 'blk', track: 0, t0: 512, data: new Float32Array(1024) };
  audio.send(null);
  audio.send(block);
  assert.equal(audio.backlog().rings, 1);
  child.stdin.writableLength = (4 << 20) + 1;
  audio.send(block);
  child.reply({ t: 'meters' });
  assert.deepEqual(events[0], { t: 'meters', dropped: 1 });
  t.mock.timers.tick(1001);
  assert.equal(audio.backlog().rings, 0);
  child.stdin.writableLength = (32 << 20) + 1;
  audio.send({ t: 'flush' });
  assert.match(events[1].message, /unresponsive/);
  audio.unmute();
  assert.equal(child.writes.length, 1);
});

test('invalid device reports are rejected instead of presented as a device list', async t => {
  const exec = t.mock.method(childProcess, 'execFile', (_path, flags, _options, done) => {
    assert.deepEqual(flags, ['--list-devices']);
    done(null, 'broken data');
  });
  const { devices } = bridge(t);
  await assert.rejects(devices('fixture', false), SyntaxError);
  assert.equal(exec.mock.callCount(), 1);
});

test('PCM leases drain only the latest 32 generations and reset on an immediate reopen', t => {
  const { PcmRoutes, encode } = bridge(t);
  const routes = new PcmRoutes();
  routes.update({ t: 'gain' });
  for (const [track, token] of [[-1, 1], [1, 0]]) {
    const message = { t: 'pcmOpen', track, token };
    routes.update(message);
    assert.equal(encode(message), undefined);
  }
  for (let token = 1; token <= 33; token++) {
    routes.update({ t: 'pcmOpen', track: 0, token, t0: 0 });
    routes.update({ t: 'pcmClose', track: 0, token, until: 512 });
  }
  const block = { t: 'blk', track: 0, token: 1, t0: 0 };
  assert.equal(routes.accepts(block), false);
  assert.equal(routes.accepts({ ...block, token: 2 }), true);
  routes.update({ t: 'pcmOpen', track: 0, token: 34 });
  assert.equal(routes.accepts({ ...block, token: 2 }), false);
  assert.equal(routes.accepts({ ...block, token: 34 }), true);
  for (const change of [{ token: 0 }, { t0: 1 }, { t: 'input' }]) assert.equal(routes.accepts({ ...block, ...change }), false);
  routes.update({ t: 'pcmClose', track: 0, token: 34 });
  assert.equal(routes.accepts({ ...block, token: 34 }), false);
});

test('control packets retain explicit resets, direct masks and strict boolean accents', t => {
  const { encode } = bridge(t);
  const decode = message => JSON.parse(encode(message).subarray(5).toString());
  assert.deepEqual(decode({ t: 'horizon', ms: null }), { t: 'horizon', ms: null });
  assert.deepEqual(decode({ t: 'click', at: 17, accent: 1 }), { t: 'click', at: 17, accent: false });
  const gains = { t: 'gains', master: 1, gains: new Float32Array(146).fill(1), direct: Array(73).fill(false) };
  gains.direct[2] = true;
  assert.deepEqual(decode(gains).direct.slice(0, 4), [0, 0, 1, 0]);
  assert.equal(encode({ ...gains, direct: [1] }), undefined);
});
