import { DeviceHost, sha256Hex } from '@wubl/host';
import { BUNDLED_DEVICES } from '../../apps/studio/src/generated/devices.ts';
import { BUNDLED_DEVICE_PINS } from '../../apps/studio/src/generated/device-pins.ts';
import { LEGACY_DEVICES } from '../../apps/studio/src/generated/legacy-devices.ts';
import { BUNDLED_WASM, BUNDLED_WASM_PINS } from '../../apps/studio/src/generated/wasm-devices.ts';
import { FLOW_INSTRUMENT } from '@wubl/host/authoring';
import { exerciseSampleProof } from './flow-host-samples.mjs';

const paths = ['iframe', 'wasm', 'napplet'];
const clock = { t0: 48000, frames: 512, bpm: 120, playing: true };
const events = [{ t: clock.t0 + 64, kind: 'on', note: 50, vel: 0.8 }];
const configure = { type: 'configure', protocol: '0.6.0', channels: 2, sampleRate: 48000, blockFrames: 512, encoding: 'f32' };

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function deadline(promise, name) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out waiting for ' + name)), 8000);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

async function artifact(id, path) {
  if (path === 'strict') return { source: FLOW_INSTRUMENT, hash: await sha256Hex(FLOW_INSTRUMENT) };
  if (path === 'wasm') {
    const { wasm, hash } = BUNDLED_WASM[id];
    return { source: wasm, hash, applicationPin: BUNDLED_WASM_PINS[id] };
  }
  const registry = path === 'napplet' ? LEGACY_DEVICES : BUNDLED_DEVICES;
  const { html, hash } = registry.find(item => item.id === id);
  return { source: html, hash, applicationPin: path === 'iframe' ? BUNDLED_DEVICE_PINS[id] : undefined };
}

async function admission(context) {
  for (const path of ['iframe', 'wasm']) {
    const { source, hash, applicationPin } = await artifact('acid', path);
    const edited = typeof source === 'string' ? source + ' ' : source.slice(1);
    const options = { title: path, protocol: 'flow', hash, applicationPin };
    const failed = await context.host.mount('changed', edited, options).then(
      handle => { handle.close(); return ''; }, error => error.message,
    );
    check(/SHA-256 mismatch|digest-verification-failed/.test(failed), path + ' changed bytes ' + failed);
    const controller = new AbortController();
    const pending = context.host.mount('withdrawn', source, { ...options, signal: controller.signal });
    controller.abort();
    const reason = await pending.then(handle => { handle.close(); return ''; }, error => error.name);
    check(reason === 'AbortError', path + ' did not abort');
  }
}

async function attach(context, id, path, fixture) {
  const { source, hash, applicationPin } = fixture ?? await artifact(id, path);
  const title = id + '-' + path;
  const protocol = path === 'napplet' ? 'napplet' : 'flow';
  const handle = await context.host.mount(title, source, { title, protocol, hash, applicationPin });
  check(handle.protocol === protocol && handle.hash === hash, title + ' lost its verified binding');
  check(handle.projection === (path === 'wasm' ? 'wasm' : 'iframe'), title + ' wrong projection');
  check(Boolean(handle.frame) === (path !== 'wasm'), title + ' wrong presentation');
  let hello, elapsed;
  let waiting = Promise.withResolvers();
  handle.onClosed(reason => {
    context.failures.push(title + ' ' + reason);
    waiting.reject(new Error(title + ' closed ' + reason));
  });
  handle.onMessage(value => {
    if (value.type === 'hello') {
      if (!hello) handle.send(configure);
      hello = value;
    }
    if (value.type === 'ready') waiting.resolve();
    if (value.type === 'block') {
      elapsed = value.ms;
      waiting.resolve(value.pcm);
    }
    if (value.type === 'state') waiting.resolve(value);
    if (value.type === 'fault') waiting.reject(new Error(title + ' ' + value.message));
  });
  await deadline(waiting.promise, title + ' ready');
  check(hello?.encodings.includes('f32'), title + ' missing f32');
  if (hello.surface) check(handle.surface?.isConnected, title + ' missing surface');
  return {
    handle, hello,
    snapshot(id) {
      waiting = Promise.withResolvers();
      handle.send({ type: 'state.get', id });
      return deadline(waiting.promise, title + ' state');
    },
    get elapsed() { return elapsed; },
    render(extra, lastReader = true) {
      waiting = Promise.withResolvers();
      handle.send({ type: 'render', ...clock, events: [], ...extra }, lastReader);
      return deadline(waiting.promise, title + ' block');
    },
  };
}

function checkBlock(pcm, label) {
  check(pcm instanceof Float32Array && pcm.length === clock.frames * 2, label + ' dimensions');
  check(pcm.every(x => Math.abs(x) <= 4) && pcm.some(x => x !== 0), label + ' samples');
}

async function registry(context) {
  check(BUNDLED_DEVICES.length === 50, 'incomplete primary registry');
  for (const { id, role } of BUNDLED_DEVICES) {
    const device = await attach(context, id, 'iframe');
    check(device.hello.role === role, id + ' wrong declared role');
    const extra = role === 'effect' ? { input: new Float32Array(clock.frames * 2).fill(0.1) } : { events };
    const block = await device.render(extra);
    check(block.length === clock.frames * 2 && block.every(x => Math.abs(x) <= 4), id + ' malformed render');
    if (device.hello.offlineSpans) {
      const frames = clock.frames * 8;
      const span = { t0: clock.t0 + clock.frames, offline: true, frames, offlineBlockFrames: clock.frames };
      if (role === 'effect') span.input = new Float32Array(frames * 2);
      const grouped = await device.render(span);
      check(grouped.length === frames * 2 && grouped.every(x => Math.abs(x) <= 4), id + ' malformed offline span');
    }
    device.handle.close();
  }
}

async function sample(context) {
  const sampler = await attach(context, 'sampler', 'iframe');
  const start = 4 * 1024 * 1024 / 8;
  const pcm = new Float32Array((start + 256) * 2);
  for (let i = start * 2; i < pcm.length; i++) pcm[i] = i % 2 ? -0.5 : 0.25;
  const id = 'sha256:' + '8'.repeat(64);
  sampler.handle.send({ type: 'sample.load', id, frames: pcm.length / 2, pcm });
  const t = clock.t0 + 64;
  const zone = { t, kind: 'zone', note: 60, sample: id, start, frames: 256, semis: 0, gain: 1 };
  const strike = { t, kind: 'on', note: 60, vel: 1 };
  // Only the second chunk has nonzero samples. Rendering may begin after the final ACK.
  const played = await sampler.render({ events: [zone, strike] });
  check(played.findIndex(x => x !== 0) === 128, 'sample missed its scheduled frame');
  check(played[144] === 0.25 && played[145] === -0.5, 'sample planes or gain changed');
  sampler.handle.send({ type: 'sample.drop', id });
  const t0 = clock.t0 + clock.frames;
  const missing = await sampler.render({ t0, events: [{ ...zone, t: t0 }, { ...strike, t: t0 }] });
  check(missing.every(x => x === 0), 'stale sample replayed');
  sampler.handle.close();
  return { pcm, zone, strike, played };
}

async function direct(context) {
  for (const source of [...paths, 'strict']) {
    const instrument = await attach(context, 'acid', source);
    const destination = source === 'wasm' ? 'iframe' : 'wasm';
    const effect = await attach(context, 'fx-saturate', destination);
    const input = await instrument.render({ events, offline: true });
    checkBlock(input, source);
    check(input.subarray(0, 128).every(x => x === 0), source + ' early note');
    const borrowed = input.slice();
    const pending = effect.render({ input, offline: true });
    check(input.buffer.byteLength === 0, destination + ' retained an exclusive effect input');
    const wet = await pending;
    checkBlock(wet, 'effect');
    if (destination === 'wasm') check(Number.isFinite(effect.elapsed) && effect.elapsed >= 0, 'missing compiled duration');
    effect.handle.close();
    instrument.handle.close();
    if (source === 'wasm' || source === 'iframe') await ownership(context, destination, borrowed, wet);
  }
}

async function ownership(context, destination, input, reference) {
  const effect = await attach(context, 'fx-saturate', destination);
  const sibling = input.slice();
  const pending = effect.render({ input, offline: true }, false);
  check(input.length === sibling.length && input.every((x, i) => Object.is(x, sibling[i])), 'borrowed input changed');
  // The host must have captured the borrowed contents before send returned.
  input.fill(0);
  const wet = await pending;
  check(wet.every((x, i) => Object.is(x, reference[i])), destination + ' read a later mutation of borrowed input');
  const alias = sibling.subarray(128);
  const expected = alias.slice();
  checkBlock(await effect.render({ input: sibling, extension: { alias }, t0: clock.t0 + clock.frames }), destination);
  check(alias.length === expected.length && alias.every((x, i) => Object.is(x, expected[i])), 'aliased input was donated');
  effect.handle.close();
}

async function mixer(context, chain, label) {
  const { port1, port2 } = new MessageChannel();
  const output = Promise.withResolvers(), complete = Promise.withResolvers();
  port1.onmessage = event => output.resolve(event.data);
  context.host.attachMixer(port2);
  const t0 = clock.t0 + clock.frames;
  check(chain({ ...clock, t0, direct: true, token: 7 }, complete.resolve), label + ' mixer route refused');
  try {
    const [block, reply] = await deadline(Promise.all([output.promise, complete.promise]), label + ' mixer');
    check(!reply.error && !reply.pcm && reply.ms.length === 2, label + ' duplicate delivery');
    check(block.t === 'blk' && block.token === 7 && block.track === 0 && block.t0 === t0, label + ' mixer lease');
    checkBlock(block.data, label + ' mixer');
  } finally { port1.close(); }
}

async function throughWorker(context, source, destination) {
  const instrument = await attach(context, 'acid', source);
  const effect = await attach(context, 'fx-saturate', destination);
  const stages = [{ handle: instrument.handle, events }, { handle: effect.handle, events: [] }];
  const label = source + ' → ' + destination;
  const chain = (block, done) => context.host.sendChain(stages, { track: 0, direct: false, ...block }, done);
  const result = Promise.withResolvers();
  check(chain(clock, result.resolve), label + ' refused');
  const reply = await deadline(result.promise, label);
  check(!reply.error && reply.ms.length === 2, label + ' ' + reply.error);
  for (const [i, path] of [source, destination].entries()) {
    if (path === 'wasm') check(Number.isFinite(reply.ms[i]) && reply.ms[i] >= 0, label + ' missing compiled timing');
  }
  checkBlock(reply.pcm, label);
  context.reference ??= reply.pcm;
  const mismatch = reply.pcm.findIndex((sample, i) => !Object.is(sample, context.reference[i]));
  check(mismatch < 0, label + ' sample mismatch at ' + mismatch);
  stages[0].events = [];
  await mixer(context, chain, label);
  const cancelled = [];
  check(chain({ ...clock, t0: clock.t0 + 1024 }, value => cancelled.push(value)), label + ' second refused');
  context.host.cancelChains(0);
  check(cancelled.length === 1 && cancelled[0].error === 'cancelled', label + ' cancellation');
  effect.handle.close();
  instrument.handle.close();
  context.chains++;
}

async function recover(context) {
  const { host, failures } = context;
  const instrument = await attach(context, 'acid', 'wasm');
  const handle = instrument.handle;
  const surface = handle.surface;
  const history = [];
  const replacement = Promise.withResolvers();
  handle.onClosed(reason => replacement.reject(new Error('Recovery closed ' + reason)));
  handle.onReconnecting(() => history.push('start'));
  handle.onReconnected(() => history.push('connected'));
  handle.onMessage(value => {
    if (value.type === 'hello') replacement.resolve();
    if (value.type === 'block') failures.push('stale worker reply');
  });
  handle.send({ type: 'render', ...clock, events, offline: true });
  host.cancelOffline();
  const error = host.worker instanceof Worker ? new ErrorEvent('error') : new MessageEvent('messageerror');
  host.worker.dispatchEvent(error);
  await deadline(replacement.promise, 'processor recovery ' + history.join() + ' in ' + host.runtimePlacement);
  check(history.join() === 'start,connected', 'recovery order');
  check(handle.surface === surface && host.sinkWorkerFailures === 1, 'replaced processor during sink recovery');
  const reply = Promise.withResolvers();
  handle.onMessage(value => { if (value.type === 'block') reply.resolve(value.pcm); });
  handle.send({ type: 'render', ...clock, events });
  checkBlock(await deadline(reply.promise, 'recovered processor'), 'recovered');
  handle.close();
}

window.flowHostTest = async mode => {
  const container = document.querySelector('main');
  const host = new DeviceHost(container, { sinkWorker: mode !== 'main', runtimeWorker: mode === 'combined' });
  const context = { host, failures: [], chains: 0 };
  try {
    check(host.runtimePlacement === (mode === 'combined' ? 'worker' : 'main'), 'unexpected runtime fallback');
    await admission(context);
    const reference = await sample(context);
    await exerciseSampleProof(context, reference, { attach, clock, check, checkBlock });
    await direct(context);
    if (mode === 'main') await registry(context);
    else {
      for (const source of paths) {
        for (const destination of paths) await throughWorker(context, source, destination);
      }
      await recover(context);
    }
  } finally { host.dispose(); }
  return { chains: context.chains, leaks: container.children.length, failures: context.failures };
};

window.surfaceFixture = { DeviceHost, BUNDLED_WASM, BUNDLED_WASM_PINS, configure, clock, events };

window.openHistoricalTorus = async () => {
  const host = new DeviceHost(document.querySelector('main'));
  const { html, hash } = LEGACY_DEVICES.find(item => item.id === 'torus');
  const handle = await host.mount('historical', html, {
    title: 'Torus', hash, protocol: 'napplet', interactive: true, legacyInteractivePin: hash,
  });
  const ready = Promise.withResolvers();
  handle.onClosed(reason => ready.reject(new Error(reason)));
  handle.onMessage(value => {
    if (value.type === 'hello') handle.send(configure);
    if (value.type === 'ready') ready.resolve();
    if (value.type === 'fault') ready.reject(new Error(value.message));
  });
  await deadline(ready.promise, 'historical Torus');
  window.closeHistoricalTorus = () => host.dispose();
};
