import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { installHostObserver, observeFlow, prepareReplyHold, verifyGuest, verifyHostGuest } from '../e2e/fixtures/flow.mjs';

function frame(script) {
  const sent = [];
  class Port extends EventTarget {
    postMessage(data, options = []) {
      sent.push(structuredClone(data, { transfer:options.transfer ?? options }));
    }
  }
  const window = {
    MessageChannel:class { port1 = new Port(); }, MessagePort:Port,
    top:{}, structuredClone, ArrayBuffer, Float32Array, DataView, performance,
  };
  window.self = window;
  window.window = window;
  runInNewContext(typeof script === 'function' ? `(${script})()` : script.content, window);
  const { port1 } = new window.MessageChannel();
  function receive(data) { port1.dispatchEvent(new MessageEvent('message', { data })); }
  return { window, sent, receive, send:port1.postMessage.bind(port1), counts:window.__flowCounts };
}

function packed(op) {
  const size = op === 4 ? 32 : 0;
  const view = new DataView(new ArrayBuffer(32 + size));
  view.setUint8(0, 1);
  view.setUint8(1, op);
  view.setUint32(4, 17, true);
  view.setUint32(8, 8, true);
  view.setUint32(12, 4, true);
  view.setUint32(28, size, true);
  return view.buffer;
}

function native(op) {
  const fields = { op, generation:17, id:8, start:0, count:4 };
  return op === 3 ? { ...fields, outputBytes:32 } : { ...fields, data:new ArrayBuffer(32) };
}

function opened() {
  const f = frame(observeFlow);
  f.receive(packed(1));
  f.send(packed(2));
  return f;
}

for (const encode of [native, packed]) {
  test(encode.name + ' work and result require a matching interval and detached output', () => {
    const { receive, send, counts, sent } = opened();
    receive(encode(3));
    const reply = encode(4), output = reply.data ?? reply;
    send(reply, { transfer:[output] });
    assert.equal(output.byteLength, 0);
    assert.equal(sent.length, 2);
    assert.deepEqual({ ...counts, other:[...counts.other] }, {
      opened:1, ready:1, pulls:1, results:1, native:Number(encode === native),
      transfers:1, detached:1, other:[],
    });
  });

  test(encode.name + ' reply fault holds only results, transferring the queued bytes once', () => {
    const { window, sent, send } = frame(prepareReplyHold);
    window.__holdReplies(true);
    send(packed(2));
    const reply = encode(4), output = reply.data ?? reply;
    new Uint8Array(output)[output.byteLength - 1] = 71;
    send(reply, [output]);
    assert.equal(output.byteLength, 0);
    assert.equal(sent.length, 1);
    assert.equal(window.__holdReplies(false).count, 1);
    assert.equal(sent.length, 2);
    assert.equal(new Uint8Array(sent[1].data ?? sent[1]).at(-1), 71);
  });
}

test('a clone cannot satisfy the native transfer witness', () => {
  const { receive, send, counts } = opened();
  receive(native(3));
  send(native(4));
  assert.equal(counts.results, 1);
  assert.equal(counts.transfers, 0);
  assert.equal(counts.detached, 0);
});

test('native intervals use unsigned integral fields and never overflow', () => {
  for (const change of [{ id:-1 }, { id:1.5 }, { count:-1 }, { start:-1 }, { start:Number.MAX_SAFE_INTEGER }]) {
    const { receive, counts } = opened();
    receive({ ...native(3), ...change });
    assert.ok(counts.other.length > 0);
  }
});

test('a live MessageChannel delivers native instrument work with no input and transfers its output', async t => {
  class LocalPort extends MessagePort {}
  class LocalChannel extends MessageChannel {
    constructor() {
      super();
      Object.setPrototypeOf(this.port1, LocalPort.prototype);
    }
  }
  const window = { top:{}, MessagePort:LocalPort, MessageChannel:LocalChannel, ArrayBuffer, DataView };
  window.self = window;
  window.window = window;
  runInNewContext(observeFlow.content, window);
  const { port1, port2 } = new window.MessageChannel();
  t.after(() => { port1.close(); port2.close(); });
  const receive = async data => {
    const next = once(port1, 'message');
    port2.postMessage(data);
    await next;
  };
  await receive(packed(1));
  await receive(native(3));
  const reply = native(4);
  new Float32Array(reply.data)[7] = 0.125;
  const next = once(port2, 'message');
  port1.postMessage(reply, [reply.data]);
  assert.equal(reply.data.byteLength, 0);
  const [delivered] = await next;
  assert.equal(new Float32Array(delivered.data)[7], 0.125);
  assert.equal(window.__flowCounts.detached, 1);
  assert.equal(window.__flowCounts.other.length, 0);
});

test('wrong generation, interval, length, carrier, duplicate and missing work are visible', () => {
  for (const change of [{ start:1 }, { id:19 }, { count:5 }, { data:new ArrayBuffer(31) }]) {
    const { receive, send, counts } = opened();
    receive(native(3));
    send({ ...native(4), ...change });
    assert.deepEqual([...counts.other], ['bad result']);
  }
  const { receive, send, counts } = opened();
  receive(native(3));
  send(packed(4));
  send(native(4));
  assert.deepEqual([...counts.other], ['bad result', 'bad result']);
  receive({ ...native(3), generation:1 });
  assert.equal(counts.other.at(-1), 'generation');
  receive({ ...native(3), outputBytes:31, id:10 });
  assert.ok(counts.other.includes('bad reservation'));
});

test('neither historical wire can stand in for a standalone session', () => {
  const { receive, send, counts } = frame(observeFlow);
  receive({ type:'flow.opened' });
  send({ type:'flow.signal', payload:{ type:'hello', transport:'legacy' } });
  receive({ type:'flow.pull', start:0, length:4, payload:{ type:'render', t0:0, frames:4 } });
  send({ type:'flow.pull.result', payload:{ type:'block', pcm:new Float32Array(8) } });
  receive({ type:'inc.opened' });
  send({ type:'inc.emit' });
  assert.equal(counts.opened, 0);
  assert.equal(counts.ready, 0);
  assert.equal(counts.results, 0);
  assert.equal(counts.pulls, 0);
  assert.equal(counts.transfers, 0);
  assert.deepEqual([...counts.other], ['flow.opened', 'flow.signal', 'flow.pull', 'flow.pull.result', 'inc.opened', 'inc.emit']);
});

test('the host observer leaves a real channel untouched on a scripted handoff', async t => {
  const { port1, port2 } = new MessageChannel();
  t.after(() => { port1.close(); port2.close(); });
  const window = new EventTarget();
  const element = { contentWindow: port2 };
  const document = { querySelectorAll: () => [element] };
  await installHostObserver({ evaluate: script => runInNewContext(script, { window, document, MessagePort }) });
  const message = new MessageEvent('message', {
    data: { type: 'napplet.hello' }, origin: 'null', source: port2, ports: [port1],
  });
  assert.equal(message.isTrusted, false);
  window.dispatchEvent(message);
  assert.equal(window.__hostFlowCounts(element), undefined);
  assert.equal(port1.postMessage, MessagePort.prototype.postMessage);
  const delivery = once(port2, 'message');
  port1.postMessage('still open');
  assert.deepEqual(await delivery, ['still open']);
});

test('both witnesses refuse a same-origin grant before inspecting the guest', async () => {
  const sandbox = 'allow-scripts allow-same-origin';
  const page = { locator: () => ({ getAttribute: name => name === 'sandbox' ? sandbox : null }) };
  for (const verify of [verifyHostGuest, verifyGuest]) {
    await assert.rejects(verify(page, 'untrusted', 'legacy'), {
      code: 'ERR_ASSERTION', actual: sandbox, expected: 'allow-scripts',
    });
  }
});
