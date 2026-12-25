const childProcess = require('node:child_process');
const { join } = require('node:path');
const { isIPv4 } = require('node:net');

const MAX_LINE = 8 << 20;
const WINDOW = 16;
const MAX_PLANS = 4096;

function launch() {
  const name = process.platform === 'win32' ? 'wubl-relay.exe' : 'wubl-relay';
  // This child needs neither credentials from the parent environment nor a user profile.
  const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {};
  return childProcess.spawn(join(process.resourcesPath, name), [], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env,
  });
}

function destination(address, loopbackOnly) {
  if (typeof address !== 'string' || address.length > 2048 || !/^wss?:\/\//i.test(address)
      || !URL.canParse(address)) return;
  const url = new URL(address);
  if (url.username || url.password || url.hash) return;
  const host = url.hostname;
  if (loopbackOnly && host !== '[::1]' && !(isIPv4(host) && host.startsWith('127.'))) return;
  return url.href;
}

// Keep proxy configuration, credentials and the approved destination out of worker control.
// Chromium may choose a different route on each operation, even to the same relay.
function routing({ port, network, loopbackOnly, stop, write }) {
  const tickets = new Map();
  let latest = 0, resolving = 0;
  const resolve = async (ticket, url) => {
    resolving++;
    let proxy;
    try { proxy = await network.resolveProxy(url); }
    catch { /* Let Chromium handle an indeterminate route, including proxy authentication. */ }
    resolving--;
    const grant = tickets.get(ticket);
    if (!grant) return;
    let route = 'browser';
    if (proxy === 'DIRECT') {
      grant.ready = true;
      route = 'native';
    } else {
      tickets.delete(ticket);
      if (loopbackOnly && !/^PROXY 127\.0\.0\.1:[0-9]{1,5}$/.test(proxy)) route = 'blocked';
    }
    port.postMessage({ ticket, route });
  };
  const receive = data => {
    const { op, ticket, id } = data;
    if (op === 'cancel') return write({ id, job: null });
    if (op === 'forget') return tickets.delete(ticket);
    if (op === 'plan') {
      if (!Number.isSafeInteger(ticket) || ticket <= latest || tickets.size >= MAX_PLANS || resolving >= MAX_PLANS) return stop();
      latest = ticket;
      const url = destination(data.url, loopbackOnly);
      if (!url) return port.postMessage({ ticket, route: 'blocked' });
      tickets.set(ticket, { url, ready: false });
      return void resolve(ticket, url);
    }
    const grant = tickets.get(ticket);
    if (op !== 'start' || !grant?.ready) return stop();
    tickets.delete(ticket);
    write({ id, job: { url: grant.url, timeout: data.timeout, method: data.method } });
  };
  return { receive, close: () => tickets.clear() };
}

// The worker owns the data port. The studio keeps the other port to end all work
// when an account changes, even if a blocked worker cannot process a shutdown.
function session({ ports, owner, start, active, network, origin }) {
  const [port, lifetime] = ports;
  const loopbackOnly = process.env.WUBL_TEST_HIDDEN === '1';
  let child;
  let pending = 0;
  const stop = () => {
    if (!active.delete(stop)) return;
    routes.close();
    if (child) child.kill();
    port.postMessage(null);
    port.close();
    lifetime.close();
  };
  const open = () => {
    child = start();
    child.once('error', stop);
    child.once('exit', stop);
    child.stdin.once('error', stop);
    child.stdout.once('error', stop);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (!active.has(stop)) return;
      // Pass through whole pipe chunks. JSON parsing and event validation belong to the worker.
      if (++pending === WINDOW) child.stdout.pause();
      port.postMessage(chunk);
    });
    child.stdin.write(JSON.stringify({ owner, loopbackOnly, origin }) + '\n');
  };
  const write = command => {
    if (!Number.isSafeInteger(command.id) || command.id <= 0 || (!child && !command.job)) return stop();
    let line;
    try { line = JSON.stringify(command); }
    catch { return stop(); }
    if (Buffer.byteLength(line) > MAX_LINE) return stop();
    if (!child) open();
    if (child.stdin.writableLength > 2 * MAX_LINE) return stop();
    child.stdin.write(line + '\n');
  };
  const routes = routing({ port, network, loopbackOnly, stop, write });
  active.add(stop);
  lifetime.on('message', stop);
  lifetime.on('close', stop);
  port.on('close', stop);
  port.on('message', ({ data }) => {
    if (!active.has(stop)) return;
    if (data === null && pending) {
      if (pending-- === WINDOW) child.stdout.resume();
      return;
    }
    if (!data || typeof data !== 'object') return stop();
    routes.receive(data);
  });
  lifetime.start();
  port.start();
}

function installRelayPorts({ ipcMain, contents, trusted, start = launch }) {
  const active = new Set();
  const close = () => { for (const stop of active) stop(); };
  const attach = (event, owner) => {
    const { ports } = event;
    const valid = owner === null || (typeof owner === 'string' && /^[a-f0-9]{64}$/.test(owner));
    if (!event.senderFrame || !trusted(event) || !valid || ports.length !== 2 || active.size >= 16) {
      for (const port of ports) port.close();
      return;
    }
    const origin = new URL(event.senderFrame.url).origin;
    session({ ports, owner, start, active, network: contents.session, origin });
  };
  ipcMain.on('relay:port', attach);
  contents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) close();
  });
  contents.on('render-process-gone', close);
  contents.once('destroyed', () => {
    ipcMain.off('relay:port', attach);
    close();
  });
}

module.exports = { installRelayPorts };
