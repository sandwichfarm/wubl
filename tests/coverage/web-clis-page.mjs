import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext, runInThisContext } from 'node:vm';
import { run as checkPage } from '../../packages/conformance/src/page.ts';
import { guestSource } from '../../packages/conformance/src/run.ts';
import { runConformance } from '../../packages/conformance/src/index.ts';
import { connectToWubl, hideWublNotice, showWublNotice, WUBL_FLOW } from '../../packages/sdk/src/index.ts';

const run = async (html, options = {}) => checkPage(html, options, await guestSource());

// Exercise the page harness directly with the repository's handwritten fixture,
// in addition to the CLI tests that run the bundled version in real Chromium.
// Each srcdoc gets its own JS realm. No filesystem or remote input is accepted.
function frameDocument(disconnectPool = false) {
  const frames = new Set();
  function append(frame) {
    const title = /<title>(.*?)<\/title>/.exec(frame.srcdoc)?.[1];
    const elements = new Map();
    const document = {
      title, getElementById: id => elements.get(id), createElement: () => ({}),
      body: { append(el) { elements.set(el.id, el); } }, addEventListener: () => undefined,
    };
    const timers = [];
    function schedule(callback, ms) {
      const timer = setTimeout(callback, ms);
      timers.push(timer);
      return timer;
    }
    const win = createContext({ document, structuredClone, performance, Float32Array, setTimeout: schedule, clearTimeout });
    win.window = win;
    frame.contentDocument = document;
    frame.contentWindow = win;
    frame.remove = () => {
      timers.forEach(clearTimeout);
      frames.delete(frame);
    };
    frames.add(frame);
    for (const [, code] of frame.srcdoc.matchAll(/<script>([\s\S]*?)<\/script>/gi)) runInContext(code, win);
    if (disconnectPool && frames.size > 1) win.__wublOpen = () => undefined;
    frame.onload();
  }
  return {
    createElement(tag) {
      assert.equal(tag, 'iframe');
      return { style: {} };
    },
    body: { append },
    querySelectorAll: selector => selector === 'iframe' ? [...frames] : [],
  };
}

async function checkPages(fixtures) {
  globalThis.document = frameDocument();
  await assert.rejects(run('<script>delete window.__wublOpen</script>'), /frame did not boot/);
  const disconnected = '<script>napplet.flow.onOpened(h => {' +
    'h.onSignal(() => {})(); h.onClosed(() => {})(); h.close();' +
    '})</script>';
  const silent = await run(disconnected, { helloTimeoutMs: 8 });
  assert.equal(silent.hello, null);
  assert.equal(silent.checks[1].detail, 'no hello');
  const html = readFileSync(join(fixtures, 'handwritten.html'), 'utf8');
  const result = await run(html, { budgetMs: 25 });
  assert.equal(result.hello.name, 'sine');
  assert.equal(result.hello.transport, 'legacy');
  const failures = result.checks.filter(check => !check.ok);
  assert.deepEqual(failures.map(check => check.severity), ['warning']);
  assert.match(failures[0].name, /notice/);
  assert.equal(document.querySelectorAll('iframe').length, 0);
  const sdk = await run(readFileSync('devices/voice/dist/device.html', 'utf8'), { budgetMs: 25 });
  assert.ok(sdk.checks.find(check => check.name.includes('notice'))?.ok);
  assert.equal(sdk.hello.transport, 'flow');
  const empty = await run(html, { pool: 0 });
  assert.ok(empty.checks.some(check => check.detail === 'harness pool exhausted'));
  globalThis.document = frameDocument(true);
  const disconnectedPool = await run(html, { pool: 1, helloTimeoutMs: 5 });
  assert.ok(disconnectedPool.checks.some(check => check.detail === 'an instance never said hello'));
}

// Exercise the reusable browser path with the same in-process page. The child
// has no browser installation, so the wrapper must report an upstream failure
// while still returning the results from the local protocol pass.
async function checkUpstreamFailure(fixtures) {
  const installation = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const loaded = globalThis.__wublConformance;
  let closed = false;
  const browser = {
    newPage: async () => ({
      setContent() { globalThis.document = frameDocument(); },
      addScriptTag({ content }) { runInThisContext(content); },
      evaluate: (fn, input) => fn(input),
      close() { closed = true; },
    }),
  };
  try {
    process.env.PLAYWRIGHT_BROWSERS_PATH = join(process.cwd(), 'empty-browser-cache');
    const report = await runConformance(join(fixtures, 'handwritten.html'), { browser, budgetMs: 25 });
    assert.ok(report.upstream.error);
    assert.ok(report.wubl.ok);
    assert.ok(!report.ok);
    assert.ok(closed);
  } finally {
    if (installation === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = installation;
    globalThis.__wublConformance = loaded;
  }
}

function checkNotices() {
  const nodes = new Map();
  let mount;
  globalThis.document = {
    createElement: () => ({ remove() { nodes.delete(this.id); } }),
    getElementById: id => nodes.get(id),
    addEventListener(event, fn) {
      assert.equal(event, 'DOMContentLoaded');
      mount = fn;
    },
    documentElement: { append(el) { nodes.set(el.id, el); } },
  };
  const module = { name: '<sine>', role: 'instrument' };
  showWublNotice(module, 'standalone');
  assert.equal(nodes.size, 0);
  mount();
  document.body = document.documentElement;
  assert.match(nodes.get('wubl-module-notice').innerHTML, /&#60;sine&#62;/);
  showWublNotice({ ...module, role: 'effect' }, 'nip5d');
  assert.match(nodes.get('wubl-module-notice').innerHTML, /an effect/);
  assert.equal(nodes.size, 1);
  hideWublNotice();
  assert.equal(nodes.size, 0);
}

async function checkFlowDetection() {
  let open;
  const onOpened = callback => {
    open = callback;
    return () => { open = undefined; };
  };
  const received = [];
  const options = { module: { name: 'sine' }, onFlow: h => received.push(h.flowId), timeoutMs: 2 };
  globalThis.window = globalThis;
  const standalone = connectToWubl(options);
  assert.equal(await standalone.kind, 'standalone');
  standalone.close();
  globalThis.napplet = {};
  const other = connectToWubl({ ...options, notice: false });
  assert.equal(await other.kind, 'nip5d');
  assert.equal(document.getElementById('wubl-module-notice'), undefined);
  globalThis.napplet = { flow: { onOpened } };
  const connection = connectToWubl(options);
  let declined = 0;
  for (const change of [{ format: 'example.video' }, { ticksPerSecond: 60 }, { capacity: 0 }]) {
    open({ ...WUBL_FLOW, ...change, flowId: 'other', close() { declined++; return true; } });
  }
  assert.equal(declined, 3);
  assert.deepEqual(received, []);
  open({ ...WUBL_FLOW, flowId: 'fixture' });
  assert.equal(await connection.kind, 'wubl');
  assert.deepEqual(received, ['fixture']);
  connection.close();
  assert.equal(open, undefined);
  const timeout = connectToWubl(options);
  assert.equal(await timeout.kind, 'nip5d');
  assert.ok(document.getElementById('wubl-module-notice'));
  open({ ...WUBL_FLOW, flowId: 'late' });
  assert.equal(await timeout.kind, 'nip5d');
  assert.equal(received[1], 'late');
  timeout.close();
  const quiet = connectToWubl({ ...options, notice: false });
  assert.equal(await quiet.kind, 'nip5d');
  quiet.close();
  connectToWubl({ ...options, timeoutMs: undefined }).close();
  assert.equal(open, undefined);
  assert.equal(document.getElementById('wubl-module-notice'), undefined);
}

export async function checkPageApi(fixtures) {
  try {
    showWublNotice({ name: 'no DOM' }, 'standalone');
    hideWublNotice();
    await checkPages(fixtures);
    await checkUpstreamFailure(fixtures);
    checkNotices();
    await checkFlowDetection();
  } finally {
    delete globalThis.napplet;
    delete globalThis.document;
    delete globalThis.window;
  }
}
