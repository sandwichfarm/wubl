// Preloaded in one disposable journey process only. Leave its assertions, source files,
// routes and production bundle intact. Capture before the journey closes each renderer.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const directory = process.env.WUBL_V8_SNAPSHOTS;
const origin = 'http://127.0.0.1:' + process.env.WUBL_PORT + '/assets/';
const launch = chromium.launch.bind(chromium);
const active = new Map();
let serial = 0;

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
  const cdp = await page.context().newCDPSession(page);
  const scripts = new Map();
  cdp.on('Debugger.scriptParsed', ({ url, scriptId, hash }) => {
    if (url.startsWith(origin) || url === 'about:srcdoc') scripts.set(scriptId, hash);
  });
  await cdp.send('Profiler.enable');
  // Keep the digests of script contexts even after a module is replaced.
  await cdp.send('Debugger.enable');
  await cdp.send('Profiler.startPreciseCoverage', { detailed: true, callCount: false });
  const flush = async () => {
    if (page.isClosed() || page.url() === 'about:blank') return;
    const { result } = await cdp.send('Profiler.takePreciseCoverage');
    const values = result.filter(script => scripts.has(script.scriptId))
      .map(script => ({ ...script, hash: scripts.get(script.scriptId) }));
    if (values.length) {
      writeFileSync(join(directory, ++serial + '.json.gz'), gzipSync(JSON.stringify(values), { level: 1 }));
    }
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
  createdBy(browser, 'newContext', context => {
    createdBy(context, 'newPage', observe);
    before(context, 'close', () => flushPages(context.pages()));
  });
  before(browser, 'close', () => flushPages(active.keys()));
  return browser;
};
