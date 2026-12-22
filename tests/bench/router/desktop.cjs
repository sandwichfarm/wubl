// Loaded only by the disposable, simulated, sandboxed benchmark package.
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { join } = require('node:path');

function startRouter(retire) {
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const child = spawn(join(__dirname, 'router-trial' + suffix), [], {
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  });
  const reader = createInterface({ input: child.stdout });
  let waiting;
  let timeout;
  function reply(value) {
    if (waiting) waiting.returnValue = value;
    waiting = undefined;
    clearTimeout(timeout);
  }
  function stop() {
    reply(null);
    reader.close();
    if (!child.killed) child.kill();
    retire();
  }
  child.once('error', stop);
  child.once('exit', stop);
  child.stdin.once('error', stop);
  reader.on('line', reply);
  return {
    stop,
    write(event, line) {
      if (waiting) {
        event.returnValue = null;
        return;
      }
      waiting = event;
      timeout = setTimeout(stop, 2000);
      child.stdin.write(line + '\n');
    },
  };
}

module.exports = ({ ipcMain, contents, trusted }) => {
  if (process.env.WUBL_TEST_CLOCK !== '1' || process.env.WUBL_TEST_HIDDEN !== '1') {
    throw Error('Router trial requires a hidden simulated session');
  }
  const routers = new Map();
  const reset = () => { for (const router of routers.values()) router.stop(); };
  contents.on('render-process-gone', reset);
  contents.on('destroyed', reset);
  contents.on('did-start-navigation', (_event, _url, inPlace, main) => {
    if (main && !inPlace) reset();
  });
  ipcMain.on('trial:inc', (event, id, line) => {
    if (!trusted(event) || typeof id !== 'string' || id.length !== 36 ||
        typeof line !== 'string' || Buffer.byteLength(line) >= 1 << 20 || /[\r\n]/.test(line)) {
      event.returnValue = null;
      return;
    }
    if (line === 'null') {
      routers.get(id)?.stop();
      event.returnValue = '{"done":null}';
      return;
    }
    if (!routers.has(id)) {
      if (routers.size >= 32) {
        event.returnValue = null;
        return;
      }
      routers.set(id, startRouter(() => routers.delete(id)));
    }
    routers.get(id).write(event, line);
  });
};
