const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { createInterface } = require('node:readline');

function launch() {
  const name = process.platform === 'win32' ? 'wubl-verify.exe' : 'wubl-verify';
  return spawn(join(process.resourcesPath, name), [], {
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
    env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
  });
}

// The renderer owns transport. Only the event, each requested byte sequence
// and the verdict cross the process boundary. No file names or URLs to open.
function verify({ port, launch, release }) {
  let child;
  let waiting = false;
  let closed = false;
  const stop = (error) => {
    if (closed) return;
    closed = true;
    if (error) port.postMessage({ error });
    port.close();
    child?.kill();
    release();
  };
  const failed = () => stop('publication verifier stopped');
  const begin = (wire) => {
    if (typeof wire !== 'string' || /[\r\n]/.test(wire)) return failed();
    try { child = launch(); } catch { return failed(); }
    child.once('error', failed);
    child.once('close', code => code || waiting ? failed() : stop());
    child.stdin.once('error', failed);
    child.stdout.once('error', failed);
    const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
    reader.once('error', failed);
    reader.on('line', line => {
      if (closed) return;
      waiting = false;
      port.postMessage(line);
    });
    waiting = true;
    child.stdin.write(wire + '\n');
  };
  port.on('close', () => stop());
  port.on('message', ({ data }) => {
    if (closed) return;
    if (waiting) return failed();
    if (!child) return begin(data);
    if (!(data instanceof Uint8Array) || data.byteLength > 0xffffffff) return failed();
    const length = Buffer.alloc(4);
    length.writeUInt32LE(data.byteLength);
    waiting = true;
    child.stdin.write(length);
    child.stdin.write(data);
  });
  port.start();
  return failed;
}

// Queue simultaneous mounts so a large song cannot launch a process per track at once.
function installVerification({ ipcMain, contents, trusted, start = launch }) {
  const active = new Map();
  const queued = new Set();
  const pump = () => {
    for (const port of queued) {
      if (active.size >= 4) break;
      queued.delete(port);
      const release = () => { active.delete(port); pump(); };
      active.set(port, verify({ port, launch: start, release }));
    }
  };
  const attach = (event) => {
    if (!event.senderFrame || !trusted(event) || event.ports.length !== 1) {
      for (const port of event.ports) port.close();
      return;
    }
    const [port] = event.ports;
    queued.add(port);
    port.once('close', () => queued.delete(port));
    pump();
  };
  const close = () => {
    for (const port of queued) {
      port.postMessage({ error: 'publication verifier stopped' });
      port.close();
    }
    queued.clear();
    for (const stop of active.values()) stop();
  };
  ipcMain.on('nip5d:verify-port', attach);
  contents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) close();
  });
  contents.on('render-process-gone', close);
  contents.once('destroyed', () => {
    ipcMain.off('nip5d:verify-port', attach);
    close();
  });
}

module.exports = { installVerification };
