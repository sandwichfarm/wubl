// Unit checks for the two sides of the benchmark-only IPC boundary. The real
// child and packaged browser are exercised by fixture/tests and session.mjs.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { NativeRouter } from './native.mjs';

test('native control traffic never includes the held payload and acknowledges handoff failure', t => {
  const calls = [], responses = [], decisions = [];
  const host = {
    eligible(window, cap) { decisions.push([window, cap]); return true; },
    deliver(window, message, attach) { decisions.push([window, message, attach]); return false; },
  };
  const router = new NativeRouter(host);
  globalThis.__trialExchange = (id, line) => {
    assert.equal(id, router.id);
    calls.push(JSON.parse(line));
    return JSON.stringify(responses.shift());
  };
  t.after(() => { delete globalThis.__trialExchange; });
  responses.push({ done: 1 }, { done: 'target' });
  assert.equal(router.register('source', 'tag', 'hash', 1), 1);
  assert.equal(router.endpoint(1), 'target');
  const message = { type: 'inc.channel.opened', channelId: 'item' };
  responses.push({ eligible: 'peer', capability: 'relay:read' },
    { deliver: 'peer', envelope: message, attach: false }, { done: null });
  router.route(1, '{"type":"inc.channel.open","id":"request","target":"target"}');
  assert.deepEqual(decisions, [['peer', 'relay:read'], ['peer', message, false]]);
  assert.deepEqual(calls.slice(-2), [true, false]);
  responses.push(...Array(5).fill({ done: null }));
  router.emit(1, 'item', 1234);
  assert.deepEqual(calls.at(-1), { op: 'route', key: 1, bytes: 1234, envelope: { type: 'inc.channel.emit', channelId: 'item' } });
  router.revoke(1);
  router.destroy(1);
  router.retire(1);
  router.free();
  assert.deepEqual(calls.slice(-4).map(command => command?.op), ['revoke', 'destroy', 'retire', undefined]);
  assert.throws(() => router.endpoint(1), /Detached/);
});

function worker() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stdin = new PassThrough();
  child.kill = () => { child.killed = true; };
  return child;
}

test('the disposable bridge rejects guests, invalid records, concurrent writes and stale sessions', async t => {
  const children = [];
  t.mock.method(childProcess, 'spawn', executable => {
    const child = worker();
    child.executable = executable;
    children.push(child);
    return child;
  });
  const { default: install } = await import('./desktop.cjs');
  const ipcMain = new EventEmitter(), contents = new EventEmitter();
  const setup = () => install({ ipcMain, contents, trusted: event => event.main });
  for (const key of ['WUBL_TEST_CLOCK', 'WUBL_TEST_HIDDEN']) {
    const old = process.env[key];
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
  process.env.WUBL_TEST_CLOCK = '0';
  assert.throws(setup, /simulated/);
  process.env.WUBL_TEST_CLOCK = process.env.WUBL_TEST_HIDDEN = '1';
  setup();
  const call = (id, line = '{}', main = true) => {
    const event = { main };
    ipcMain.emit('trial:inc', event, id, line);
    return event;
  };
  const id = crypto.randomUUID();
  assert.equal(call(id, '{}', false).returnValue, null);
  assert.equal(call('bad').returnValue, null);
  assert.equal(call(id, '{}\n{}').returnValue, null);
  assert.equal(children.length, 0);
  const event = call(id);
  const [child] = children;
  assert.equal(child.stdin.read().toString(), '{}\n');
  assert.equal(call(id).returnValue, null);
  child.stdout.write('{"done":1}\n');
  assert.equal(event.returnValue, '{"done":1}');
  const pending = call(id);
  contents.emit('did-start-navigation', null, '/', true, true);
  assert.equal(child.killed, undefined);
  contents.emit('did-start-navigation', null, '/', false, true);
  assert.equal(child.killed, true);
  assert.equal(pending.returnValue, null);
  child.emit('exit');
  for (let i = 0; i < 32; i++) call(crypto.randomUUID());
  assert.equal(call(id).returnValue, null);
  contents.emit('destroyed');
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  try {
    const alternate = process.platform === 'win32' ? 'linux' : 'win32';
    Object.defineProperty(process, 'platform', { value: alternate });
    call(id);
  } finally { Object.defineProperty(process, 'platform', platform); }
  assert.notEqual(children.at(-1).executable.endsWith('.exe'), child.executable.endsWith('.exe'));
  assert.equal(call(id, 'null').returnValue, '{"done":null}');
  assert.ok(children.every(item => item.killed));
});
