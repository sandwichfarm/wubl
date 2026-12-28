const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { readFileSync, writeFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { desktop } = require('./desktop-fixture.cjs');

const count = spy => spy.mock.callCount();
const args = spy => spy.mock.calls.map(call => call.arguments);

function navigate(contents, main = true, inPlace = false) {
  contents.emit('did-start-navigation', { isMainFrame: main, isSameDocument: inPlace }, '', inPlace, main);
}

test('the main process keeps the hidden window sandboxed and filters navigation and external links', async t => {
  const { win, app, shell, contents, Menu, server, endpoint, chat } = await desktop(t, { workers: true });
  assert.equal(win.config.show, false);
  assert.deepEqual(args(app.commandLine.appendSwitch), [['use-mock-keychain']]);
  const { webPreferences: prefs } = win.config;
  assert.ok(prefs.sandbox && prefs.webSecurity && prefs.contextIsolation);
  assert.ok(!prefs.nodeIntegration && !prefs.nodeIntegrationInSubFrames && !prefs.webviewTag);
  assert.deepEqual(prefs.additionalArguments, ['--wubl-sink-worker', '--wubl-runtime-worker']);
  assert.ok(args(Menu.setApplicationMenu)[0][0].some(item => item.role === 'editMenu'));
  const preventDefault = t.mock.fn();
  contents.emit('will-navigate', { preventDefault });
  contents.emit('will-attach-webview', { preventDefault });
  assert.equal(count(preventDefault), 2);
  const external = ['https://example.invalid/', 'http://example.invalid/', 'mailto:a@example.invalid', 'lightning:ln' + '1'.repeat(20)];
  for (const url of [...external, 'file:///local', 'javascript:void(0)', 'lightning:short']) {
    assert.deepEqual(contents.windowOpen({ url }), { action: 'deny' });
  }
  assert.deepEqual(args(shell.openExternal).flat(), external);
  app.emit('second-instance');
  assert.equal(count(win.restore), 1);
  assert.equal(count(win.focus), 1);
  app.emit('before-quit');
  for (const close of [server.close, endpoint.stop, chat.close]) assert.equal(count(close), 1);
  win.emit('closed');
  assert.equal(count(app.quit), 1);
});

test('a second invocation exits without constructing a window and subframes receive no capabilities', async t => {
  const { win, app, window } = await desktop(t, { lock: false, subframe: true });
  assert.equal(win.config, undefined);
  assert.equal(count(app.commandLine.appendSwitch), 0);
  assert.equal(window.wublAudio, undefined);
  assert.equal(window.wublChatGPT, undefined);
  assert.equal(window.wublKeystore, undefined);
  assert.equal(count(app.quit), 1);
});

for (const [failure, expected] of [
  [Object.assign(Error('bind failed'), { code: 'EADDRINUSE' }), /saved local studio port is busy/],
  [Error('Studio assets unavailable'), /Studio assets unavailable/],
]) {
  test('startup failure reports ' + failure.message + ' and exits cleanly', async t => {
    const { app, win, dialog } = await desktop(t, { failure });
    assert.equal(win.config, undefined);
    assert.equal(count(app.quit), 1);
    assert.match(args(dialog.showErrorBox)[0][1], expected);
    app.emit('second-instance');
    assert.equal(count(win.focus), 0);
  });
}

test('opt-in diagnostics omit request parameters and rotate the bounded audio log', async t => {
  const { webRequest, profile, window, audio } = await desktop(t, { diagnostics: true });
  const request = { url: 'https://api.openai.com/v1/models?private=omit', method: 'GET', statusCode: 200 };
  webRequest.completed({ ...request, webContentsId: 1, responseHeaders: { 'Access-Control-Allow-Origin': ['*'] } });
  webRequest.completed(request);
  webRequest.failed({ ...request, error: 'closed', webContentsId: 2 });
  webRequest.failed({ ...request, error: 'cancelled' });
  const log = readFileSync(join(profile, 'net.log'), 'utf8');
  assert.match(log, /\/v1\/models status=200 acao=true from=page/);
  assert.match(log, /acao=false from=main/);
  assert.match(log, /err=closed from=page/);
  assert.match(log, /err=cancelled from=main/);
  assert.doesNotMatch(log, /private|omit/);
  await window.wublAudio.start(() => {});
  audio.settings.log('started');
  const path = join(profile, 'audio.log');
  writeFileSync(path, Buffer.alloc(262145));
  audio.settings.log('restarted');
  assert.equal(statSync(path + '.1').size, 262145);
  assert.match(readFileSync(path, 'utf8'), /restarted/);
});

test('a host refuses requests from a guest, a stale document, another window or a destroyed page', async t => {
  const { invoke, contents, event, ipcMain, audio, clipboard } = await desktop(t);
  const guest = { ...event, senderFrame: { url: event.senderFrame.url } };
  for (const name of ['audio:start', 'audio:devices', 'audio:output', 'audio:unmute', 'audio:restart', 'audio:input',
    'audio:reserve-push', 'agent:copy', 'agent:mcp', 'edit:run', 'chatgpt:host', 'chatgpt:api', 'keystore:open']) {
    await assert.rejects(invoke(guest, name), /Invalid/);
  }
  await assert.rejects(invoke({ ...event, sender: {} }, 'audio:devices'), /Invalid/);
  await invoke(event, 'audio:start');
  ipcMain.emit('audio:ack', guest);
  ipcMain.emit('audio:command', guest, { t: 'flush' });
  assert.equal(count(audio.acknowledge), 0);
  assert.equal(count(audio.send), 0);
  contents.mainFrame.url += 'stale';
  await assert.rejects(invoke(event, 'agent:copy', 'text'), /Invalid/);
  assert.equal(count(clipboard.writeText), 0);
  contents.destroyed = true;
  await assert.rejects(invoke(event, 'audio:devices'), /Invalid/);
});

test('clock acknowledgements survive a renderer exception and device controls target only a started engine', async t => {
  const { window, audio, contents } = await desktop(t, { platform: 'win32' });
  const api = window.wublAudio;
  assert.ok(api.sinkWorker && api.runtimeWorker);
  await assert.rejects(api.restart(), /Invalid/);
  await assert.rejects(api.output(null), /Invalid/);
  await assert.rejects(api.input(false), /Invalid/);
  await assert.rejects(api.unmute(), /Invalid/);
  await assert.rejects(api.reservePush(true), /Invalid/);
  assert.deepEqual(await api.devices(), { inputs: [], outputs: [] });
  const seen = [];
  const driver = await api.start(data => {
    seen.push(data);
    if (data.t === 'clock') throw Error('renderer stalled');
  }, 'speaker-1');
  assert.equal(driver, 'simulated');
  assert.match(audio.file, /wubl-audio\.exe$/);
  assert.equal(audio.settings.output, 'speaker-1');
  assert.throws(() => api.start(() => {}), /already started/);
  assert.throws(() => audio.deliver({ t: 'clock', frame: 12 }), /renderer stalled/);
  audio.deliver({ t: 'meters' });
  assert.equal(count(audio.acknowledge), 1);
  assert.deepEqual(seen.map(e => e.t), ['clock', 'meters']);
  assert.equal(await api.restart(), true);
  await api.output('speaker-2');
  await api.unmute();
  assert.deepEqual(args(audio.output), [['speaker-2']]);
  assert.equal(count(audio.unmute), 1);
  await assert.rejects(api.output('../invalid'), /Invalid/);
  contents.mainFrame.url += 'different';
  audio.deliver({ t: 'meters' });
  contents.destroyed = true;
  audio.deliver({ t: 'meters' });
  assert.equal(seen.length, 2);
});

test('simulated input and Push reservations respect denials and a session closed during a pending decision', async t => {
  const { window, audio, dialog, systemPreferences, contents, ipcRenderer } = await desktop(t);
  const api = window.wublAudio;
  await assert.rejects(ipcRenderer.invoke('audio:start', '/bad'), /Invalid/);
  await api.start(() => {});
  await assert.rejects(ipcRenderer.invoke('audio:start'), /Invalid/);
  await assert.rejects(api.reservePush(1), /Invalid/);
  await assert.rejects(api.input('yes'), /Invalid/);
  await assert.rejects(api.input(true, 'invalid!'), /Invalid/);
  await assert.rejects(api.input(true), /declined/);
  await assert.rejects(api.reservePush(true), /MIDI permission declined/);
  assert.equal(count(audio.input), 0);
  assert.equal(count(audio.reservePush), 0);
  dialog.showMessageBox = async () => ({ response: 1 });
  await assert.rejects(api.input(true), /permission denied/);
  systemPreferences.askForMediaAccess = async name => name === 'microphone';
  await api.input(true, 'input-1');
  await api.input(false);
  assert.deepEqual(args(audio.input), [[true, 'input-1'], [false, null]]);
  await api.reservePush(true);
  await api.reservePush(false);
  assert.deepEqual(args(audio.reservePush), [[true], [false]]);
  const delayed = Promise.withResolvers();
  dialog.showMessageBox = () => delayed.promise;
  const pending = api.input(true);
  navigate(contents);
  delayed.resolve({ response: 1 });
  await assert.rejects(pending, /Session closed/);
  assert.equal(count(audio.input), 2);
  assert.equal(count(audio.stop), 1);
});

function lane() {
  const port = new EventEmitter();
  port.start = () => { port.started = true; };
  port.close = () => { port.closed = true; port.emit('close'); };
  port.write = data => port.emit('message', { data });
  return port;
}

test('only the current PCM owner can send from a worker, and stale ports cannot survive reload or crash', async t => {
  const { window, audio, contents, event, ipcMain } = await desktop(t);
  const received = [];
  await window.wublAudio.start(m => received.push(m));
  const port = lane();
  const attach = ports => window.message({
    source: window, isTrusted: true, origin: window.location.origin, data: { type: 'wubl.mixer.attach' }, ports,
  });
  attach([port]);
  assert.ok(port.started);
  const block = { t: 'blk', token: 4, track: 0, t0: 512, data: new Float32Array(1024) };
  port.write(block);
  const open = { t: 'pcmOpen', track: 0, token: 4, t0: 512 };
  window.wublAudio.send(open);
  assert.deepEqual(received, [{ t: 'pcmReady', track: 0, token: 4 }]);
  port.write({ ...block, t0: 0 });
  port.write(block);
  port.write({ ...block, token: 3 });
  assert.deepEqual(args(audio.send), [[open], [block]]);
  window.wublAudio.send({ t: 'pcmOpen', track: 2, token: 5 });
  assert.deepEqual(received.at(-1), { t: 'pcmReady', track: 2, token: 5 });
  const guest = lane();
  ipcMain.emit('audio:mixer-port', { ...event, sender: {}, ports: [guest] });
  assert.ok(guest.closed);
  const invalid = [lane(), lane()];
  ipcMain.emit('audio:mixer-port', { ...event, ports: invalid });
  assert.ok(invalid.every(p => p.closed));
  for (let i = 1; i < 16; i++) attach([lane()]);
  const extra = lane();
  attach([extra]);
  assert.ok(extra.closed);
  navigate(contents, false);
  navigate(contents, true, true);
  assert.ok(!port.closed);
  navigate(contents);
  assert.ok(port.closed);
  port.write(block);
  assert.equal(count(audio.send), 3);
  const last = lane();
  attach([last]);
  contents.emit('render-process-gone');
  assert.ok(last.closed);
});

test('the preload passes verification and relay ports only on a trusted Studio self-message', async t => {
  const { window } = await desktop(t);
  const [data, lifetime, verify] = [lane(), lane(), lane()];
  data.postMessage = t.mock.fn();
  verify.postMessage = t.mock.fn();
  const attach = {
    source: window, isTrusted: true, origin: window.location.origin,
    data: { type: 'wubl.relay.attach', owner: null }, ports: [data, lifetime],
  };
  for (const change of [{ source: {} }, { origin: 'null' }, { isTrusted: false }, { ports: [data] }, { data: {} }]) {
    window.message({ ...attach, ...change });
  }
  assert.ok(!data.started && !lifetime.started);
  window.message(attach);
  assert.ok(data.started && lifetime.started);
  lifetime.close();
  assert.ok(data.closed);
  assert.deepEqual(args(data.postMessage), [[null]]);
  window.message({ ...attach, data: { type: 'wubl.verify.attach' }, ports: [verify] });
  assert.ok(verify.started);
  verify.write(null);
  assert.deepEqual(args(verify.postMessage), [[{ error: 'publication verifier stopped' }]]);
});

test('clipboard operations only dispatch bounded text and supported edit commands', async t => {
  const { window, clipboard, contents } = await desktop(t);
  await window.wublAgent.copy('synthetic clipboard text');
  await assert.rejects(window.wublAgent.copy(null), /Invalid copy/);
  await assert.rejects(window.wublAgent.copy('x'.repeat((1 << 22) + 1)), /Invalid copy/);
  assert.deepEqual(args(clipboard.writeText), [['synthetic clipboard text']]);
  for (const command of ['copy', 'cut', 'paste', 'selectAll']) await window.wublEdit.run(command);
  await assert.rejects(window.wublEdit.run('reload'), /Invalid edit/);
  assert.deepEqual(contents.edits, ['copy', 'cut', 'paste', 'selectAll']);
});

test('agent calls are paired by id, return plain JSON, sanitize media and isolate failed tools', async t => {
  const { window, endpoint } = await desktop(t);
  const api = window.wublAgent;
  const tools = [{ name: 'read' }];
  await assert.rejects(api.mcp('yes'), /Invalid agent/);
  assert.deepEqual(await api.mcp(true, tools), { tools });
  api.serve(async (name, input) => {
    if (name === 'throws') throw Error('rejected');
    if (name === 'plain') return Promise.reject('plain rejection');
    if (name === 'unspecified') return { ok: false };
    if (name === 'invalid') return { ok: true, result: 1n };
    if (name === 'none') return { ok: true };
    return {
      ok: true, result: { input, omitted: undefined },
      media: [null, { data: 4 }, { type: 'audio', mime: 'audio/wav', data: 'AA==', internal: 'omitted' }],
    };
  });
  assert.throws(() => api.serve(() => {}), /Already answering/);
  const [read, empty, failed, malformed] = await Promise.all([
    endpoint.call('read', { index: 3 }), endpoint.call('none', {}), endpoint.call('throws', {}), endpoint.call('invalid', {}),
  ]);
  assert.deepEqual(read, {
    ok: true, result: { input: { index: 3 } }, media: [{ type: 'audio', mime: 'audio/wav', data: 'AA==' }],
  });
  assert.deepEqual(empty, { ok: true, result: null });
  assert.deepEqual(failed, { ok: false, error: 'rejected' });
  assert.deepEqual(await endpoint.call('plain', {}), { ok: false, error: 'plain rejection' });
  assert.deepEqual(await endpoint.call('unspecified', {}), { ok: false, error: 'failed' });
  assert.deepEqual(malformed, { ok: false, error: 'result is not JSON' });
  assert.equal(await api.mcp(false), null);
  assert.equal(count(endpoint.stop), 1);
});

test('pending calls reject on timeout, reload or disable and ignore stale or forged results', async t => {
  const { window, endpoint, contents, ipcMain, event, events } = await desktop(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const result = endpoint.call('read', {});
  const id = events.at(-1)[1].id;
  ipcMain.emit('agent:result', { ...event, sender: {} }, { id, ok: true });
  for (const bad of [null, { id: 1.5 }, { id: 99 }]) ipcMain.emit('agent:result', event, bad);
  t.mock.timers.tick(120000);
  await assert.rejects(result, /did not answer/);
  ipcMain.emit('agent:result', event, { id, ok: true });
  const reload = endpoint.call('read', {});
  navigate(contents);
  await assert.rejects(reload, /Studio reloaded/);
  const disabled = endpoint.call('read', {});
  await window.wublAgent.mcp(false);
  await assert.rejects(disabled, /Endpoint turned off/);
  contents.mainFrame.url += 'stale';
  await assert.rejects(endpoint.call('read', {}), /Studio is not open/);
  contents.destroyed = true;
  await assert.rejects(endpoint.call('read', {}), /Studio is not open/);
});

test('hidden sessions have no OS vault, including legacy access', async t => {
  const { window } = await desktop(t);
  const vault = window.wublKeystore;
  assert.equal(await vault.available(), false);
  assert.equal(await vault.open(), null);
  await assert.rejects(vault.save(Buffer.alloc(32).toString('base64')), /No system keystore/);
  assert.equal(await vault.remove(), true);
  assert.equal(await vault.legacy.open('a'.repeat(64)), null);
  assert.equal(await vault.legacy.remove('a'.repeat(64)), true);
});

test('account IPC copies only serializable settings and routes each command to the in-memory adapter', async t => {
  const { window, chat, shell, net } = await desktop(t);
  const api = window.wublChatGPT;
  assert.equal(await api.host(), 'local');
  assert.equal(await api.read('fixture'), null);
  const settings = { name: 'local', unused: undefined };
  await api.write('fixture', settings);
  settings.name = 'changed';
  await api.write('fixture', null);
  assert.deepEqual(args(chat.write), [['fixture', { name: 'local' }], ['fixture', null]]);
  assert.equal(await api.listen(), 8765);
  await api.open('fixture:first');
  await api.reopen('fixture:again');
  assert.deepEqual(args(shell.openExternal), [['fixture:first'], ['fixture:again']]);
  await api.cancel();
  await api.usage();
  assert.equal(count(chat.cancel), 1);
  assert.equal(count(chat.usage), 1);
  assert.deepEqual(await api.auth({ mock: true }), { status: 204 });
  assert.deepEqual(args(net.fetch), [[{ mock: true }, undefined]]);
});

test('streamed replies stop at the first terminal event, abort, invocation failure or renderer loss', async t => {
  const { window, chat, contents, ipcRenderer } = await desktop(t);
  const api = window.wublChatGPT;
  const received = [];
  for (const id of [1, 2, 3]) {
    assert.deepEqual(await api.api({ id }, ev => received.push([id, ev.type])), { status: 200 });
  }
  const chunk = { type: 'chunk' };
  chat.streams.get(1)(chunk);
  chat.streams.get(2)(chunk);
  await api.apiAbort(2);
  assert.deepEqual(args(chat.abortApi), [[2]]);
  chat.streams.get(2)(chunk);
  chat.streams.get(1)({ type: 'end' });
  chat.streams.get(1)(chunk);
  await assert.rejects(api.api({ id: 4, reject: true }, () => assert.fail('listener leaked')), /unavailable/);
  ipcRenderer.emit('chatgpt:api:event', {}, 4, chunk);
  contents.destroyed = true;
  chat.streams.get(3)(chunk);
  assert.deepEqual(received, [[1, 'chunk'], [2, 'chunk'], [1, 'end']]);
});

test('disarm revokes an outstanding microphone approval even after a new input opens', async t => {
  const { window, audio, dialog, systemPreferences } = await desktop(t);
  const api = window.wublAudio;
  await api.start(() => {});
  const prompt = Promise.withResolvers();
  systemPreferences.askForMediaAccess = t.mock.fn(async () => true);
  dialog.showMessageBox = () => prompt.promise;
  const old = api.input(true, 'input-1');
  await api.input(false);
  dialog.showMessageBox = async () => ({ response: 1 });
  await api.input(true, 'input-2');
  prompt.resolve({ response: 1 });
  await assert.rejects(old, /superseded/);
  assert.equal(count(systemPreferences.askForMediaAccess), 1);
  assert.deepEqual(args(audio.input), [[false, null], [true, 'input-2']]);
});

test('disarm during system permission prevents a late native microphone open', async t => {
  const { window, audio, dialog, systemPreferences } = await desktop(t);
  const api = window.wublAudio;
  await api.start(() => {});
  const permission = Promise.withResolvers();
  const started = Promise.withResolvers();
  dialog.showMessageBox = async () => ({ response: 1 });
  systemPreferences.askForMediaAccess = () => {
    started.resolve();
    return permission.promise;
  };
  const old = api.input(true);
  await started.promise;
  await api.input(false);
  permission.resolve(true);
  await assert.rejects(old, /superseded/);
  assert.deepEqual(args(audio.input), [[false, null]]);
});
