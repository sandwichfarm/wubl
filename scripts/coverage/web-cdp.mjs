// Preloaded in one disposable journey process only. Leave its assertions, source files,
// routes and production bundle intact. Capture before the journey closes each renderer.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const directory = process.env.WUBL_V8_SNAPSHOTS;
const assets = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/assets\//;
const launch = chromium.launch.bind(chromium);
const active = new Map();
const fenced = new WeakSet();
let serial = 0;

async function localOnly(context) {
  if (fenced.has(context)) return;
  fenced.add(context);
  const outside = /^(?:https?|wss?):\/\/(?!(?:127\.0\.0\.1|localhost)(?::\d+)?\/)/i;
  await context.route(outside, route => route.abort());
  await context.routeWebSocket(outside, socket => socket.close());
}

function createdBy(target, method, callback) {
  const create = target[method].bind(target);
  target[method] = async (...args) => {
    const object = await create(...args);
    await callback(object);
    return object;
  };
}

function before(target, method, callback) {
  const run = target[method].bind(target);
  target[method] = async (...args) => {
    await callback();
    return run(...args);
  };
}

async function observe(page) {
  if (active.has(page)) return;
  await localOnly(page.context());
  const cdp = await page.context().newCDPSession(page);
  const scripts = new Map();
  cdp.on('Debugger.scriptParsed', ({ url, scriptId, hash }) => {
    if (assets.test(url) || url === 'about:srcdoc') scripts.set(scriptId, hash);
  });
  await cdp.send('Profiler.enable');
  // Keep the digests of script contexts even after a module is replaced.
  await cdp.send('Debugger.enable');
  const start = () => cdp.send('Profiler.startPreciseCoverage', { detailed: true, callCount: false });
  await start();
  const flush = async () => {
    if (page.isClosed() || page.url() === 'about:blank') return;
    const { result } = await cdp.send('Profiler.takePreciseCoverage');
    const values = result.filter(script => scripts.has(script.scriptId))
      .map(script => ({ ...script, hash: scripts.get(script.scriptId) }));
    if (values.length) {
      writeFileSync(join(directory, ++serial + '.json.gz'), gzipSync(JSON.stringify(values), { level: 1 }));
    }
  };
  // The protocol disables optimized code while precise counters are enabled.
  // Save all prior page and guest ranges, allow normal optimization during
  // a timed check, then profile the same still-playing rig for a full window.
  page[Symbol.for('wubl.coverage.deferSample')] = async () => {
    await flush();
    await cdp.send('Profiler.stopPreciseCoverage');
    return async ms => {
      await start();
      await page.waitForTimeout(ms);
    };
  };
  active.set(page, flush);
  before(page, 'reload', flush);
  before(page, 'goto', flush);
  before(page, 'close', flush);
  page.once('close', () => active.delete(page));
}

async function flushPages(pages) {
  for (const page of pages) await active.get(page)?.();
}

chromium.launch = async (options = {}) => {
  const args = [
    ...(options.args ?? []), '--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  ];
  const browser = await launch({ ...options, headless: true, args });
  createdBy(browser, 'newPage', observe);
  createdBy(browser, 'newContext', async context => {
    await localOnly(context);
    createdBy(context, 'newPage', observe);
    before(context, 'close', () => flushPages(context.pages()));
  });
  before(browser, 'close', () => flushPages(active.keys()));
  return browser;
};
