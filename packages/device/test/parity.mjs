import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter, on } from 'node:events';
import { installGuest } from '@sandwichfarm/flow/guest';
import { connect } from '@sandwichfarm/flow/session';
import { runDevice } from '../src/flow.ts';
import {
  AUDIO_PROFILE, PROTOCOL_VERSION, SampleSender, decodeAudioResult, decodeDeviceSignal,
  decodeNativeAudioResult, encodeAudioWork, encodeNativeAudioWork, encodeShellSignal,
} from '@wubl/protocol';

function open(definition, samples, native) {
  const { port1, port2 } = new MessageChannel();
  const post = port2.postMessage.bind(port2);
  let transfers = 0;
  port2.postMessage = (record, transfer) => {
    if (record instanceof ArrayBuffer) assert.deepEqual(transfer, [record]);
    else {
      assert(native);
      assert(record.data instanceof ArrayBuffer);
      assert.equal(transfer[0], record.data);
      assert.deepEqual(transfer.slice(1), record.signals ?? []);
    }
    post(record, transfer);
    for (const buffer of transfer) assert.equal(buffer.byteLength, 0);
    transfers += transfer.length;
  };
  globalThis.flow = installGuest(port2);
  runDevice(definition);
  const responses = new EventEmitter();
  const queue = on(responses, 'reply', { signal: AbortSignal.timeout(10000) });
  const reply = value => responses.emit('reply', value);
  const flow = connect(port1, {
    generation: 1, timeoutMs: 2000,
    offer: { profile: AUDIO_PROFILE, minor: 0, rate: 48000, capacity: 1, maxBytes: 256 * 1024,
      ...(native ? { carrier: 'native' } : {}) },
    onReady(ready) {
      assert.equal(ready.carrier, native ? 'native' : undefined);
      reply({ type: 'opened', description: ready.description });
    },
    onSignal(meta, data) {
      if (sender.accept(meta, data)) return reply({ type: 'sample.ack' });
      reply(decodeDeviceSignal(meta, data));
    },
    onResult(result) {
      const block = native ? decodeNativeAudioResult(result, result.context) : decodeAudioResult(result);
      for (const { meta, data } of result.signals ?? []) reply(decodeDeviceSignal(meta, data));
      reply({ ...block, id: result.id });
    },
    onClosed: reason => reply({ type: 'closed', reason }),
  });
  const sender = new SampleSender((meta, data) => flow.signal(meta, data), 256 * 1024);
  return {
    next: async () => (await queue.next()).value[0],
    signal: message => assert(flow.signal(encodeShellSignal(message))),
    load: () => sender.begin({ type: 'sample.load', id: 's', frames: 2400, pcm: samples(2400, 42) }),
    send(render, hello) {
      if (!native) return flow.work(encodeAudioWork(render, hello));
      const { bypass, ...work } = encodeNativeAudioWork(render, hello, true);
      const id = flow.work({ ...work, context: bypass });
      if (render.input || render.sidechain) {
        const shared = render.input ?? render.sidechain;
        assert(shared.buffer.byteLength > shared.byteLength, 'A partial view must leave the backing intact');
      }
      return id;
    },
    transfers: () => transfers,
    close() {
      flow.close();
      void queue.return();
      delete globalThis.flow;
    },
  };
}

async function start(session, definition) {
  const opened = await session.next();
  assert.equal(opened.type, 'opened');
  const hello = await session.next();
  assert.equal(hello.type, 'hello');
  assert.equal(hello.name, opened.description.name);
  assert.equal(hello.role, opened.description.role);
  assert.equal(hello.transport, 'flow');
  assert.equal(hello.offlineSpans, definition.offlineSpans ? true : undefined);
  assert.deepEqual(hello.encodings, ['f32']);
  session.signal({ type: 'configure', protocol: PROTOCOL_VERSION, blockFrames: 512, sampleRate: 48000,
    channels: 2, encoding: 'f32' });
  assert.deepEqual(await session.next(), { type: 'ready' });
  if (definition.samples) {
    session.load();
    assert.equal((await session.next()).type, 'sample.ack');
  }
  return hello;
}

async function measure(session, id, def, offline, { renders, controlHash }) {
  const hello = await start(session, def);
  const { transport, offlineSpans, ...common } = hello;
  const controls = [common, { type: 'ready' }];
  const hash = createHash('sha256');
  let nonZero = 0, pulls = 0, reports = 0, frames = 0;
  for (const pull of renders(def, 'f32', offline)) {
    // The standalone profile omits a false offline flag.
    const ordinal = session.send({ ...pull.payload, offline: offline || undefined }, hello);
    // Configure and a sample upload each consume one outbound signal ordinal.
    pulls++;
    assert.equal(ordinal, pulls + 1 + Number(!!def.samples));
    let response = await session.next();
    while (response.type === 'report') {
      assert.deepEqual([response.t0, response.frames], [pull.start, pull.length]);
      controls.push(response);
      reports++;
      response = await session.next();
    }
    assert.deepEqual([response.type, response.id, response.t0, response.frames], ['block', ordinal, pull.start, pull.length]);
    assert(response.pcm instanceof Float32Array && response.pcm.every(Number.isFinite));
    if (response.pcm.some(v => v !== 0)) nonZero++;
    frames += response.frames;
    hash.update(response.pcm);
  }
  session.signal({ type: 'state.get', id: 'read' });
  const state = await session.next();
  assert.deepEqual([state.type, state.id], ['state', 'read']);
  controls.push(state);
  if (def.samples) session.signal({ type: 'sample.drop', id: 's' });
  const packets = pulls + controls.length;
  assert.equal(session.transfers(), packets + 1 + Number(!!def.samples), 'Each control and block must transfer once');
  return { id, role: def.role, encoding: 'f32', offline, pulls, frames, nonZero, reports,
    pcm: hash.digest('hex'), packets, controls: controlHash(controls) };
}

export async function standalone(devices, stimulus, native) {
  globalThis.window = globalThis;
  globalThis.document = { addEventListener() {}, getElementById() { return null; } };
  const rows = [];
  let transfers = 0;
  for (const [id, def] of devices) {
    for (const offline of [false, true]) {
      const session = open(def, stimulus.samples, native);
      try {
        rows.push(await measure(session, id, def, offline, stimulus));
        transfers += session.transfers();
      } catch (cause) {
        throw new Error('Standalone FLOW failed for ' + id, { cause });
      } finally {
        session.close();
      }
    }
  }
  process.stdout.write(JSON.stringify({ rows, transfers }));
}
