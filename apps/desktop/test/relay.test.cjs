const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { setImmediate: settle } = require('node:timers/promises');
const { installRelayPorts } = require('../relay.cjs');

const owner = '01'.repeat(32);
const origin = 'http://127.0.0.1:1234';
const url = 'ws://127.0.0.1:8080/sub?x=y';
const startRequest = { op: 'start', ticket: 1, id: 1, timeout: 500, method: { op: 'count', filters: [{}] } };

async function grant(port) {
  port.send({ op: 'plan', ticket: 1, url });
  await settle();
  assert.deepEqual(port.sent.pop(), { ticket: 1, route: 'native' });
}

async function begin(port) {
  await grant(port);
  port.send(startRequest);
}

class Port extends EventEmitter {
  sent = [];
  closed = false;
  started = false;
  postMessage(data) { this.sent.push(data); }
  send(data) { this.emit('message', { data }); }
  start() { this.started = true; }
  close() { this.closed = true; this.emit('close'); }
}

function harness(packaged = false) {
  const ipcMain = new EventEmitter(), contents = new EventEmitter();
  contents.session = { resolveProxy: async () => 'DIRECT' };
  const top = { url: origin + '/' };
  const children = [];
  const start = () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), killed: 0,
      kill() { this.killed++; },
    });
    children.push(child);
    return child;
  };
  const trusted = e => e.sender === contents && e.senderFrame === top && e.senderFrame.url === origin + '/';
  installRelayPorts({ ipcMain, contents, trusted, start: packaged ? undefined : start });
  const attach = (key = owner, override = {}) => {
    const event = { sender: contents, senderFrame: top, ports: [new Port(), new Port()], ...override };
    ipcMain.emit('relay:port', event, key);
    return event.ports;
  };
  return { ipcMain, contents, top, children, attach, start };
}

test('relay access is limited to the exact studio document, an account and a pair of dedicated ports', () => {
  const { attach, top } = harness();
  for (const pair of [
    attach(owner, { sender: {} }),
    attach(owner, { senderFrame: { url: top.url } }),
    attach(owner, { senderFrame: null }),
    attach(owner, { ports: [new Port()] }),
    attach('invalid'), attach('A'.repeat(64)), attach({ owner }),
  ]) assert.ok(pair.every(port => port.closed && !port.started));
  top.url += 'different-document';
  assert.ok(attach().every(port => port.closed));
});

test('one lazily started helper per account and deterministic teardown on sign out or worker death', async () => {
  const { children, attach } = harness();
  const [data, lifetime] = attach(), [publicData] = attach(null);
  assert.equal(children.length, 0);
  await begin(data);
  await begin(publicData);
  const [child, publicChild] = children;
  const [session, request] = child.stdin.read(child.stdin.readableLength).toString().trim().split('\n');
  assert.deepEqual(JSON.parse(session), { owner, origin, loopbackOnly: process.env.WUBL_TEST_HIDDEN === '1' });
  assert.deepEqual(JSON.parse(request), { id: 1, job: { url, timeout: 500, method: startRequest.method } });
  data.send({ op: 'cancel', id: 1 });
  assert.deepEqual(JSON.parse(child.stdin.read().toString()), { id: 1, job: null });
  assert.equal(JSON.parse(publicChild.stdin.read().toString().split('\n')[0]).owner, null);
  lifetime.send(null);
  assert.equal(child.killed, 1);
  assert.equal(publicChild.killed, 0);
  assert.deepEqual(data.sent, [null]);
  data.send('late');
  child.stdout.write('also late');
  assert.equal(child.stdin.read(), null);
  assert.deepEqual(data.sent, [null]);
  publicData.close();
  assert.equal(publicChild.killed, 1);
});

test('packaged launches are hidden and inherit no tokens or keys', async t => {
  const { attach, start } = harness(true);
  const spawn = t.mock.method(require('node:child_process'), 'spawn', start);
  process.resourcesPath = '/app/resources';
  t.after(() => { delete process.resourcesPath; });
  for (const platform of ['darwin', 'linux', 'win32']) {
    const mock = t.mock.property(process, 'platform', platform);
    const [port] = attach();
    await begin(port);
    const [file, args, options] = spawn.mock.calls.at(-1).arguments;
    const name = platform === 'win32' ? 'wubl-relay.exe' : 'wubl-relay';
    assert.equal(file, require('node:path').join(process.resourcesPath, name));
    assert.deepEqual(args, []);
    assert.deepEqual(options.env, platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {});
    assert.equal(options.windowsHide, true);
    port.close();
    mock.mock.restore();
  }
});

test('relay chunks use UTF-8 streaming and stop until the worker drains a full window', async () => {
  const { attach, children } = harness();
  const [port] = attach();
  await begin(port);
  const { stdout } = children[0];
  const note = Buffer.from('♫');
  stdout.write(note.subarray(0, 1));
  assert.equal(port.sent.length, 0);
  stdout.write(note.subarray(1));
  assert.equal(port.sent[0], '♫');
  for (let i = 1; i < 16; i++) stdout.write(String(i));
  assert.ok(stdout.isPaused());
  port.send(null);
  assert.ok(!stdout.isPaused());
  port.send(null);
  assert.ok(!port.closed && !stdout.isPaused(), 'ordinary acknowledgements keep streaming below the window');
  port.close();
});

test('a malformed or unbounded command cannot inject additional lines or fill a stalled pipe', async () => {
  const { attach, children } = harness();
  for (const bad of [null, {}, false, 'a\nb', '{}\r{}', startRequest, { op: 'cancel', id: 1 }]) {
    const [port] = attach();
    port.send(bad);
    assert.ok(port.closed);
  }
  for (const bad of [{ method: 1n }, { method: 'x'.repeat(8 << 20) }, { id: 0 }, { id: NaN }]) {
    const [port] = attach();
    await grant(port);
    port.send({ ...startRequest, ...bad });
    assert.ok(port.closed);
  }
  assert.equal(children.length, 0);
  const [port] = attach();
  await begin(port);
  Object.defineProperty(children[0].stdin, 'writableLength', { value: (16 << 20) + 1 });
  port.send({ op: 'cancel', id: 1 });
  assert.ok(port.closed);
});

test('top-level navigation, crash, destruction and host pipe failure close the session exactly once', async () => {
  const { attach, children, contents, ipcMain } = harness();
  for (const signal of ['exit', 'error', 'stdin', 'stdout']) {
    const [port] = attach();
    await begin(port);
    const child = children.at(-1);
    if (signal === 'stdin' || signal === 'stdout') child[signal].emit('error', new Error('test'));
    else child.emit(signal);
    assert.ok(port.closed);
    assert.equal(child.killed, 1);
  }
  const [first] = attach();
  contents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.ok(!first.closed);
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.ok(first.closed);
  const [second] = attach();
  contents.emit('render-process-gone');
  assert.ok(second.closed);
  for (let i = 0; i < 16; i++) assert.ok(attach()[0].started);
  assert.ok(attach()[0].closed);
  contents.emit('destroyed');
  assert.equal(ipcMain.listenerCount('relay:port'), 0);
});

function configure(hidden) {
  const { attach, contents, children } = harness();
  const before = process.env.WUBL_TEST_HIDDEN;
  process.env.WUBL_TEST_HIDDEN = hidden ? '1' : '0';
  const [port, lifetime] = attach();
  if (before === undefined) delete process.env.WUBL_TEST_HIDDEN;
  else process.env.WUBL_TEST_HIDDEN = before;
  return { port, lifetime, network: contents.session, children };
}

test('only an unambiguous Chromium DIRECT grant can reach a native socket, once and bound to the exact URL', async () => {
  const { port, network, children } = configure(false);
  const requested = [];
  const proxy = ['PROXY private:3128; DIRECT', '', 'DIRECT; PROXY private:3128', 'SOCKS5 private:1080', null, 'DIRECT'];
  network.resolveProxy = async url => {
    requested.push(url);
    const result = proxy.shift();
    if (result === null) throw new Error('confidential proxy settings');
    return result;
  };
  const url = 'wss://public.example.org/sub?key=1';
  for (let ticket = 1; ticket <= 6; ticket++) {
    port.send({ op: 'plan', ticket, url });
    await settle();
    assert.deepEqual(port.sent.pop(), { ticket, route: ticket === 6 ? 'native' : 'browser' });
    assert.equal(children.length, 0);
  }
  assert.deepEqual(requested, Array(6).fill(url));
  port.send({ ...startRequest, ticket: 6, url: 'wss://other.example.org/' });
  const { stdin } = children[0];
  const line = stdin.read(stdin.readableLength).toString().split('\n')[1];
  assert.equal(JSON.parse(line).job.url, url);
  port.send({ ...startRequest, ticket: 6, id: 2 });
  assert.ok(port.closed);
});

test('hidden sessions cannot resolve external destinations or select an external proxy', async () => {
  const { port, network, children } = configure(true);
  let calls = 0;
  network.resolveProxy = async () => ++calls === 1 ? 'PROXY private:8080' : 'PROXY 127.0.0.1:8888';
  let ticket = 0;
  for (const address of [[], 'wss://127.0.0.1/' + 'x'.repeat(2048), 'file:///path', 'ws://', 'ws://user@127.0.0.1',
    'ws://:pwd@127.0.0.1/', url + '#unsafe', 'ws://127.0.0.1.example.org', 'ws://192.0.2.1', url]) {
    port.send({ op: 'plan', ticket: ++ticket, url: address });
    await settle();
    assert.deepEqual(port.sent.pop(), { ticket, route: 'blocked' });
  }
  port.send({ op: 'plan', ticket: ++ticket, url: 'ws://[::1]:9090/' });
  await settle();
  assert.deepEqual(port.sent.pop(), { ticket, route: 'browser' });
  assert.equal(calls, 2);
  port.send({ ...startRequest, ticket });
  assert.ok(port.closed);
  assert.equal(children.length, 0);
});

test('cancelled, unresolved and stale plans cannot start any operation', async () => {
  for (const action of ['forget', 'start', 'close', 'reuse', 'invalid']) {
    const { port, network, lifetime, children } = configure(true);
    const { promise, resolve } = Promise.withResolvers();
    network.resolveProxy = () => promise;
    port.send({ op: 'plan', ticket: 1, url });
    if (action === 'forget') port.send({ op: 'forget', ticket: 1 });
    if (action === 'start') port.send(startRequest);
    if (action === 'close') lifetime.send(null);
    if (action === 'reuse') port.send({ op: 'plan', ticket: 1, url });
    if (action === 'invalid') port.send({ op: 'plan', ticket: '2', url });
    resolve('DIRECT');
    await settle();
    assert.deepEqual(port.sent, action === 'forget' ? [] : [null]);
    assert.equal(children.length, 0);
    port.close();
  }
});

test('pending proxy checks and unused grants stay bounded even when a caller cancels repeatedly', async () => {
  for (const forget of [false, true]) {
    const { port, network, children } = configure(true);
    const { promise, resolve } = Promise.withResolvers();
    network.resolveProxy = () => promise;
    for (let ticket = 1; ticket <= 4096; ticket++) {
      port.send({ op: 'plan', ticket, url });
      if (forget) port.send({ op: 'forget', ticket });
    }
    assert.ok(!port.closed);
    port.send({ op: 'plan', ticket: 4097, url });
    assert.ok(port.closed);
    resolve('DIRECT');
    await settle();
    assert.deepEqual(port.sent, [null]);
    assert.equal(children.length, 0);
  }
});

function preload(isMainFrame) {
  const window = { location: { origin }, addEventListener(name, fn) { this[name] = fn; } };
  const posts = [];
  const electron = {
    contextBridge: { exposeInMainWorld(key, value) { window[key] = value; } },
    ipcRenderer: { postMessage(...args) { posts.push(args); }, on() {} },
  };
  runInNewContext(readFileSync(require.resolve('../preload.cjs'), 'utf8'), {
    window, process: { isMainFrame, argv: [] }, require(name) { assert.equal(name, 'electron'); return electron; },
  });
  return { window, posts };
}

test('preload refuses forged messages and guest frames and transfers no account settings or secrets', () => {
  assert.equal(preload(false).window.wublRelay, undefined);
  const { window, posts } = preload(true);
  assert.equal(window.wublRelay, true);
  const data = { type: 'wubl.relay.attach', owner, secret: 'never sent' };
  const event = { source: window, isTrusted: true, origin, data, ports: [new Port(), new Port()] };
  for (const bad of [{ source: {} }, { origin: 'null' }, { isTrusted: false }, { ports: [new Port()] }]) {
    window.message({ ...event, ...bad });
  }
  assert.equal(posts.length, 0);
  window.message(event);
  const [channel, payload, ports] = posts[0];
  assert.equal(channel, 'relay:port');
  assert.equal(payload, owner);
  assert.deepEqual([...ports], event.ports);
  for (const [type, channel] of [['wubl.mixer.attach', 'audio:mixer-port'], ['wubl.verify.attach', 'nip5d:verify-port']]) {
    window.message({ ...event, data: { type }, ports: [new Port()] });
    assert.equal(posts.at(-1)[0], channel);
  }
});
