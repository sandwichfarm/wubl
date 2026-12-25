import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { runInThisContext } from 'node:vm';
import { runDevice } from '../../../packages/device/src/index.ts';
import { PROTOCOL_VERSION, checkHello, checkReport, decodePcm } from '../../../packages/protocol/src/index.ts';
import { WUBL_FLOW, legacyDeviceApi } from '../../../packages/sdk/src/index.ts';
import { createFlow } from '../../../packages/shim/src/generated/flow/binding.ts';
import { renders, samples } from './stimulus.mjs';
import { controlHash } from './standalone.mjs';

// The production guest binding takes the final ownership decision. A real
// structured clone makes premature reuse or detachment visible to both legs.
function open({ transport, runtime }, definition, flowId) {
  const messages = [];
  let transfers = 0;
  let marked = 0;
  const binding = createFlow((message, transfer = []) => {
    assert.equal(message.flowId, flowId);
    const move = transport === 'flow' && message.payload?.pcm instanceof Float32Array;
    assert.equal(transfer.length, move ? 1 : 0);
    if (move) assert.equal(transfer[0], message.payload.pcm.buffer);
    messages.push(structuredClone(message, { transfer }));
    if (move) {
      assert.equal(transfer[0].byteLength, 0);
      transfers++;
    }
  });
  const receive = message => binding.receive(structuredClone({ ...message, flowId }));
  const signal = payload => receive({ type: 'flow.signal', payload });
  globalThis.napplet = { flow: binding.api };
  if (transport === 'legacy') {
    globalThis.napplet.inc = legacyDeviceApi(binding.api, {
      onLegacyHello() { marked++; }, onViolation: assert.fail,
    });
  }
  runtime(definition);
  receive({ type: 'flow.opened', ...WUBL_FLOW });
  assert.equal(messages.length, 1, 'Expected one hello');
  const hello = messages[0].payload;
  assert.equal(messages[0].type, 'flow.signal');
  assert.equal(hello.transport, transport, 'Check the reference SDK predates FLOW');
  assert.equal(marked, transport === 'legacy' ? 1 : 0);
  assert.equal(hello.offlineSpans, transport === 'flow' && definition.offlineSpans ? true : undefined);
  assert.notEqual(typeof checkHello(hello), 'string', 'Invalid device hello');
  delete hello.offlineSpans;
  delete hello.transport;
  return { messages, signal, receive, dispose: binding.dispose, transferred: () => transfers };
}

function answer(session, pull) {
  const start = session.messages.length;
  session.receive({ type: 'flow.pull', ...pull });
  const emitted = session.messages.slice(start);
  const result = emitted.pop();
  assert.equal(result?.type, 'flow.pull.result', 'Missing result for ' + pull.id);
  assert.equal(result.id, pull.id);
  assert.equal(result.error, undefined);
  const { type, t0, frames, pcm } = result.payload;
  assert.deepEqual([type, t0, frames], ['block', pull.start, pull.length]);
  for (const message of emitted) {
    assert.equal(message.type, 'flow.signal');
    assert.notEqual(typeof checkReport(message.payload), 'string', 'Expected a report before the block');
    assert.deepEqual([message.payload.t0, message.payload.frames], [t0, frames]);
  }
  return { pcm, reports: emitted.length };
}

function render(session, definition, encoding, offline) {
  const bytes = createHash('sha256');
  let nonZero = 0, pulls = 0, frames = 0, reports = 0;
  for (const pull of renders(definition, encoding, offline)) {
    const result = answer(session, pull);
    const pcm = result.pcm;
    const floats = decodePcm(pcm, pull.length);
    assert.ok(floats?.every(Number.isFinite), 'Invalid PCM in ' + pull.id);
    if (floats.some(sample => sample !== 0)) nonZero++;
    if (encoding === 'f32') {
      assert.ok(pcm instanceof Float32Array);
      bytes.update(pcm);
    } else {
      assert.equal(typeof pcm, 'string');
      bytes.update(Buffer.from(pcm, 'base64'));
    }
    frames += pull.length;
    pulls++;
    reports += result.reports;
  }
  assert.ok(nonZero > 0, 'No audible samples');
  return { pulls, frames, nonZero, reports, pcm: bytes.digest('hex') };
}

function controlField(_key, value) {
  if (Object.is(value, -0)) return { number: '-0' };
  if (value instanceof ArrayBuffer) return { buffer: Buffer.from(value).toString('base64') };
  if (!ArrayBuffer.isView(value)) return value;
  return { view: value.constructor.name, bytes: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64') };
}

function measure(guest, id, definition, encoding, offline) {
  const session = open(guest, definition, `${id}-${encoding}-${offline}`);
  const { signal, messages } = session;
  try {
    signal({ type: 'configure', protocol: PROTOCOL_VERSION, blockFrames: 512, sampleRate: 48000, channels: 2, encoding });
    assert.equal(messages[1]?.type, 'flow.signal');
    assert.equal(messages[1].payload.type, 'ready');
    if (definition.samples) signal({ type: 'sample.load', id: 's', frames: 2400, pcm: samples(2400, 42) });
    const blocks = render(session, definition, encoding, offline);
    signal({ type: 'state.get', id: 'read' });
    assert.equal(messages.at(-1).type, 'flow.signal');
    assert.equal(messages.at(-1).payload.type, 'state');
    assert.equal(messages.at(-1).payload.id, 'read');
    if (definition.samples) signal({ type: 'sample.drop', id: 's' });
    const controls = createHash('sha256');
    for (const message of messages) {
      if (message.type === 'flow.signal') controls.update(JSON.stringify(message, controlField));
    }
    assert.equal(messages.length, blocks.pulls + blocks.reports + 3);
    const transfers = session.transferred();
    assert.equal(transfers, guest.transport === 'flow' && encoding === 'f32' ? blocks.pulls : 0);
    const row = { id, role: definition.role, encoding, offline, ...blocks, packets: messages.length, controls: controls.digest('hex') };
    const signals = messages.filter(message => message.type === 'flow.signal').map(message => message.payload);
    if (encoding === 'f32') {
      assert(signals[0].encodings.includes('f32'));
      signals[0] = { ...signals[0], encodings: ['f32'] };
    }
    return { row, transfers, common: controlHash(signals) };
  } finally {
    session.dispose();
  }
}

export function run(reference, devices) {
  const transport = process.argv[2];
  globalThis.window = globalThis;
  globalThis.document = { addEventListener() {}, getElementById() { return null; } };
  globalThis.reportError = error => { throw error; };
  if (transport === 'legacy') runInThisContext(reference, { filename: 'reference-sdk.js' });
  const guest = { transport, runtime: transport === 'legacy' ? globalThis.wubl.runDevice : runDevice };
  const rows = [];
  const common = [];
  let transfers = 0;
  for (const [id, definition] of devices) {
    for (const [encoding, offline] of [['f32', false], ['f32', true], ['i16b64', true]]) {
      try {
        const result = measure(guest, id, definition, encoding, offline);
        transfers += result.transfers;
        rows.push(result.row);
        if (encoding === 'f32') common.push({ ...result.row, controls: result.common });
      } catch (cause) {
        throw new Error([transport, id, encoding, offline ? 'offline' : 'live'].join(' '), { cause });
      }
    }
  }
  const referenceSDK = createHash('sha256').update(reference).digest('hex');
  process.stdout.write(JSON.stringify({ referenceSDK, transfers, rows, common }));
}
