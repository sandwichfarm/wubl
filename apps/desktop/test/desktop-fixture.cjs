// Load the real main process and preload against paired, in-memory Electron endpoints.
// No provider, device, machine credentials or Electron process is involved.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setImmediate: settle } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');
const { PcmRoutes, deviceId } = require('../bridge.cjs');

const origin = 'http://127.0.0.1:4321';

function replace(t, object, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  Object.defineProperty(object, key, { configurable: true, writable: true, value });
  t.after(() => {
    if (descriptor) Object.defineProperty(object, key, descriptor);
    else delete object[key];
  });
}

function dependency(t, specifier, exports) {
  const filename = require.resolve(specifier);
  replace(t, require.cache, filename, { id: filename, filename, loaded: true, exports });
}

// CI builds the native helpers without installing Electron. Resolve the host's
// Electron imports to this test's in-memory module even in a bare checkout.
function installElectron(t, mock) {
  const filename = join(__dirname, 'electron-double.cjs');
  const url = pathToFileURL(filename).href;
  const hooks = registerHooks({
    resolve(id, context, next) {
      return id === 'electron' ? { url, shortCircuit: true } : next(id, context);
    },
  });
  t.after(() => hooks.deregister());
  replace(t, require.cache, filename, { id: filename, filename, loaded: true, exports: mock });
}

function ipcEndpoints() {
  const handles = new Map(), events = [];
  const ipcMain = Object.assign(new EventEmitter(), { handle: (name, fn) => handles.set(name, fn) });
  const ipcRenderer = new EventEmitter();
  const session = Object.assign(new EventEmitter(), {
    setPermissionRequestHandler(fn) { this.request = fn; },
    setPermissionCheckHandler(fn) { this.check = fn; },
    setDevicePermissionHandler(fn) { this.device = fn; },
  });
  const contents = Object.assign(new EventEmitter(), {
    session, mainFrame: { url: origin + '/' }, edits: [],
    getURL() { return this.mainFrame.url; },
    isDestroyed() { return this.destroyed === true; },
    setWindowOpenHandler(fn) { this.windowOpen = fn; },
    send(name, ...args) {
      events.push([name, ...args]);
      ipcRenderer.emit(name, {}, ...args);
    },
  });
  for (const command of ['copy', 'cut', 'paste', 'selectAll']) contents[command] = () => contents.edits.push(command);
  const event = { sender: contents, senderFrame: contents.mainFrame };
  const invoke = async (source, name, ...args) => {
    const fn = handles.get(name);
    assert.ok(fn, name);
    return fn(source, ...args);
  };
  ipcRenderer.invoke = (name, ...args) => invoke(event, name, ...args);
  ipcRenderer.send = (name, ...args) => ipcMain.emit(name, event, ...args);
  ipcRenderer.postMessage = (name, payload, ports) => ipcMain.emit(name, { ...event, ports }, payload);
  const window = { location: { origin }, addEventListener(name, fn) { this[name] = fn; } };
  const contextBridge = { exposeInMainWorld(key, api) { window[key] = api; } };
  return { ipcMain, ipcRenderer, contextBridge, contents, event, invoke, window, events };
}

function electron(t, host, options) {
  const app = Object.assign(new EventEmitter(), {
    commandLine: { appendSwitch: t.mock.fn() },
    getPath: () => host.profile, requestSingleInstanceLock: () => options.lock !== false,
    whenReady: () => Promise.resolve(), quit: t.mock.fn(),
  });
  const webRequest = {
    onCompleted(filter, fn) { this.filter = filter; this.completed = fn; },
    onErrorOccurred(_filter, fn) { this.failed = fn; },
  };
  const win = Object.assign(new EventEmitter(), {
    webContents: host.contents, restore: t.mock.fn(), focus: t.mock.fn(),
    async loadURL(url) { assert.equal(url, origin + '/'); },
  });
  function BrowserWindow(config) { win.config = config; return win; }
  const dialog = { showErrorBox: t.mock.fn(), showMessageBox: async () => ({ response: 0 }) };
  const systemPreferences = { askForMediaAccess: async () => false };
  const shell = { openExternal: t.mock.fn() }, clipboard = { writeText: t.mock.fn() };
  const net = { fetch: t.mock.fn(async () => ({ status: 204 })) };
  const Menu = { buildFromTemplate: items => items, setApplicationMenu: t.mock.fn() };
  Object.assign(host, { app, win, dialog, systemPreferences, shell, clipboard, net, webRequest, Menu });
  return {
    ...host, BrowserWindow, session: { defaultSession: { webRequest } },
    safeStorage: { isEncryptionAvailable: () => assert.fail('Unexpected OS credential access') },
  };
}

function serviceDoubles(t, host, options) {
  const audio = {
    ready: Promise.resolve('simulated'), input: t.mock.fn(), stop: t.mock.fn(), send: t.mock.fn(),
    acknowledge: t.mock.fn(), restart: t.mock.fn(() => true), output: t.mock.fn(), unmute: t.mock.fn(),
    reservePush: t.mock.fn(),
  };
  const supervise = (file, simulated, deliver, settings) => {
    assert.equal(simulated, true);
    Object.assign(audio, { file, deliver, settings });
    return audio;
  };
  const devices = (_file, simulated) => { assert.equal(simulated, true); return { outputs: [], inputs: [] }; };
  dependency(t, '../bridge.cjs', { PcmRoutes, deviceId, supervise, devices });
  const server = { origin, close: t.mock.fn() };
  dependency(t, '../server.cjs', { serve: async () => {
    if (options.failure) throw options.failure;
    return server;
  } });
  const endpoint = { start: t.mock.fn(tools => ({ tools })), stop: t.mock.fn() };
  dependency(t, '../mcp.cjs', { mcpEndpoint({ call }) { endpoint.call = call; return endpoint; } });
  const chat = {
    hostId: () => 'local', read: t.mock.fn(() => null), write: t.mock.fn(), listen: () => 8765,
    close: t.mock.fn(), cancel: t.mock.fn(), usage: t.mock.fn(), abortApi: t.mock.fn(),
    streams: new Map(),
    api(request, deliver) {
      if (request.reject) throw Error('unavailable');
      this.streams.set(request.id, ev => deliver(request.id, ev));
      return { status: 200 };
    },
  };
  dependency(t, '../chatgpt.cjs', { chatgptHost(_dir, adapter) {
    return Object.assign(chat, { open: adapter.openExternal, reopen: adapter.openExternal, auth: adapter.fetch });
  } });
  Object.assign(host, { audio, chat, endpoint, server });
}

async function desktop(t, options = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'wubl-host-fixture-'));
  t.after(() => rmSync(profile, { force: true, recursive: true }));
  const host = { profile, ...ipcEndpoints() };
  const mock = electron(t, host, options);
  installElectron(t, mock);
  serviceDoubles(t, host, options);
  replace(t, process, 'isMainFrame', !options.subframe);
  replace(t, process, 'resourcesPath', profile);
  replace(t, global, 'window', host.window);
  t.mock.property(process, 'platform', options.platform ?? 'darwin');
  t.mock.property(process, 'argv', [...process.argv, '--wubl-sink-worker', '--wubl-runtime-worker']);
  t.mock.method(console, 'error', () => {});
  for (const [key, value] of Object.entries({
    WUBL_TEST_CLOCK: '1', WUBL_TEST_HIDDEN: options.lock === false ? '0' : '1',
    WUBL_NET_LOG: options.diagnostics ? '1' : '0',
    WUBL_SINK_WORKER: options.workers ? '1' : '0', WUBL_RUNTIME_WORKER: options.workers ? '1' : '0',
  })) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  for (const file of ['../main.cjs', '../preload.cjs']) {
    const name = require.resolve(file);
    t.after(() => { delete require.cache[name]; });
    require(name);
  }
  await settle();
  t.after(() => host.app.emit('before-quit'));
  return host;
}

module.exports = { desktop };
