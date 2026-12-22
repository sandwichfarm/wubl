const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');
const { installVerification } = require('../verification.cjs');

const channel = 'nip5d:verify-port';
const request = JSON.stringify({ get: 'a'.repeat(64), servers: [] });

function endpoint() {
  const port = Object.assign(new EventEmitter(), { replies: [], open: false, closed: false });
  port.start = () => { port.open = true; };
  port.postMessage = data => port.replies.push(data);
  port.send = data => port.emit('message', { data });
  port.close = () => { port.closed = true; port.emit('close'); };
  return port;
}

function verifier(install = installVerification) {
  const ipcMain = new EventEmitter();
  const contents = new EventEmitter();
  const children = [];
  const top = {};
  const start = () => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => { child.killed = true; };
    children.push(child);
    return child;
  };
  install({ ipcMain, contents, trusted: event => event.senderFrame === top, start: install === installVerification ? start : undefined });
  const attach = (senderFrame = top, ports = [endpoint()]) => {
    ipcMain.emit(channel, { senderFrame, ports });
    return ports[0];
  };
  return { attach, contents, ipcMain, children };
}

test('verification requires the trusted document and one private port', () => {
  const { attach, children } = verifier();
  for (const guest of [attach({}), attach(null), attach(undefined, [endpoint(), endpoint()])]) {
    assert.ok(guest.closed && !guest.open);
  }
  assert.equal(children.length, 0);
});

test('one signed event header and a bounded view travel over the native pipes', () => {
  const { attach, children } = verifier();
  const port = attach();
  port.send('{}');
  const [child] = children;
  assert.equal(child.stdin.read().toString(), '{}\n');
  child.stdout.write(request.slice(0, 3));
  assert.deepEqual(port.replies, []);
  child.stdout.write(request.slice(3) + '\n');
  assert.deepEqual(port.replies, [request]);
  port.send(new Uint8Array([99, 0, 255, 88]).subarray(1, 3));
  assert.deepEqual([...child.stdin.read(6)], [2, 0, 0, 0, 0, 255]);
  child.stdout.write('{"error":"bad hash"}\n');
  child.emit('close', 0);
  assert.deepEqual(port.replies, [request, '{"error":"bad hash"}']);
  assert.ok(port.closed);
  port.send('{}');
  child.stdout.write(request + '\n');
  assert.equal(port.replies.length, 2);
});

test('malformed frames, duplicate sends and child failures fail closed', () => {
  const { attach, children } = verifier();
  for (const invalid of ['{}\n{}', 4]) {
    const port = attach();
    port.send(invalid);
    assert.ok(port.closed);
  }
  assert.equal(children.length, 0);
  for (const fail of [
    (port) => port.send(new Uint8Array()),
    (port, child) => { child.stdout.write(request + '\n'); port.send('bad response'); },
    (_, child) => child.emit('error', Error('missing binary')),
    (_, child) => child.stdout.emit('error', Error('broken pipe')),
    (_, child) => child.stdin.emit('error', Error('broken pipe')),
    (_, child) => child.emit('close', 0),
    (_, child) => child.emit('close', 1),
  ]) {
    const port = attach();
    port.send('{}');
    const child = children.at(-1);
    fail(port, child);
    assert.ok(port.closed && child.killed);
    assert.match(port.replies.at(-1).error, /stopped/);
  }
});

test('queued ports follow live process slots and navigation revokes active and pending work', () => {
  const { ipcMain, contents, attach, children } = verifier();
  const ports = Array.from({ length: 7 }, () => attach());
  assert.equal(ports.filter(p => p.open).length, 4);
  ports[0].send('{}');
  ports[4].close();
  ports[0].close();
  assert.ok(children[0].killed && ports[5].open);
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.equal(ports[1].closed, false);
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.ok(ports.every(p => p.closed));
  assert.equal(ports[6].open, false);
  const next = attach();
  contents.emit('render-process-gone');
  assert.ok(next.closed);
  contents.emit('destroyed');
  assert.equal(ipcMain.listenerCount(channel), 0);
});

test('the packaged launcher selects only the bundled executable and passes no profile or secrets', () => {
  const filename = require.resolve('../verification.cjs');
  for (const platform of ['darwin', 'linux', 'win32']) {
    const module = { exports: {} };
    let invocation;
    const spawn = (...args) => { invocation = args; throw Error('cannot spawn'); };
    runInNewContext(readFileSync(filename, 'utf8'), {
      module,
      require: name => name === 'node:child_process' ? { spawn } : require(name),
      process: { platform, resourcesPath: '/bundle', env: { SystemRoot: 'windows', secret: 'private' } },
    }, { filename });
    const port = verifier(module.exports.installVerification).attach();
    port.send('{}');
    assert.ok(port.closed);
    const [executable, args, options] = invocation;
    assert.equal(executable, join('/bundle', platform === 'win32' ? 'wubl-verify.exe' : 'wubl-verify'));
    assert.equal(args.length, 0);
    assert.deepEqual({ ...options.env }, platform === 'win32' ? { SystemRoot: 'windows' } : {});
    assert.equal(options.windowsHide, true);
  }
});
