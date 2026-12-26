// Preloaded in one disposable journey process only. Leave its assertions, source files,
// routes and production bundle intact. Capture before the journey closes each renderer.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { guestScript, throughFrames } from './web-frame-targets.mjs';
import { observePage, watchChildren } from './web-profile.mjs';

const directory = process.env.WUBL_V8_SNAPSHOTS;
const inline = process.env.WUBL_V8_INLINE === '1';
const processor = process.env.WUBL_V8_PROCESSOR === '1';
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

// Console messages can originate in a guest. Reconstruct only the bounded
// watchdog fields for this 32-track fixture. They carry no assertion credit.
function reportWatchdog(message) {
  if (message.type() !== 'warning') return;
  const match = /^\[wubl\] (acid|fx-saturate) on track ([1-9]|[12]\d|3[0-2]) stopped: no audio for ([1-9]\d{0,5}) ms$/.exec(message.text());
  if (!match) return;
  const [, kind, track, ms] = match;
  console.warn(`[wubl coverage] ${kind} track ${Number(track)} watchdog ${Number(ms)} ms`);
}

async function observe(page) {
  if (active.has(page)) return;
  await localOnly(page.context());
  const cdp = await page.context().newCDPSession(page);
  // Only the four worker programs contribute counters to the processor run.
  // Precise page coverage would disable optimization on the live Studio graph.
  const sample = processor ? undefined : await observePage(cdp);
  const children = [];
  const errors = [];
  const targets = processor ? throughFrames(cdp, errors) : cdp;
  const snapshot = processor || process.env.WUBL_V8_REALMS === '1' ? await watchChildren(targets, children, { blobs: processor }) : undefined;
  const start = () => cdp.send('Profiler.startPreciseCoverage', { detailed: true, callCount: false });
  if (sample) await start();
  const flush = async (final = false) => {
    if (page.isClosed()) return;
    await snapshot?.(final);
    if (errors.length) throw new AggregateError(errors, 'Frame profiling failed');
    if (!inline && page.url() === 'about:blank') return;
    const values = sample ? (await sample()).filter(script => inline || assets.test(script.url) || guestScript(script)) : [];
    for (const { realm, result } of children.splice(0)) {
      for (const script of result) {
        const blob = processor && realm === 'worker' && script.url.startsWith('blob:');
        if (assets.test(script.url) || blob) values.push({ ...script, realm });
      }
    }
    if (values.length) {
      writeFileSync(join(directory, ++serial + '.json.gz'), gzipSync(JSON.stringify(values), { level: 1 }));
    }
  };
  // The protocol disables optimized code while precise counters are enabled.
  // Save all prior page and guest ranges, allow normal optimization during
  // a timed check, then profile the same still-playing rig for a full window.
  if (sample) page[Symbol.for('wubl.coverage.deferSample')] = async () => {
    await flush();
    await cdp.send('Profiler.stopPreciseCoverage');
    return async ms => {
      await start();
      await page.waitForTimeout(ms);
    };
  };
  if (processor) {
    page[Symbol.for('wubl.coverage.sample')] = () => flush();
    page.on('console', reportWatchdog);
  }
  active.set(page, flush);
  before(page, 'reload', flush);
  before(page, 'goto', flush);
  before(page, 'close', () => flush(true));
  page.once('close', () => active.delete(page));
}

async function flushPages(pages) {
  for (const page of pages) await active.get(page)?.(true);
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
