// An isolated profile and the simulated audio clock exercise the extracted package.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resources } from '../../apps/desktop/paths.mjs';
import { launch, ready } from '../../apps/desktop/test/session.mjs';
import { nodeCoverage } from './web-map.mjs';

function packageFiles(sources) {
  const aliases = new Map();
  for (const file of sources) {
    if (!file.endsWith('.cjs')) continue;
    const bundled = join(resources, 'app', basename(file));
    assert(readFileSync(bundled).equals(readFileSync(file)), 'Rebuild package before measuring ' + file);
    aliases.set(bundled, file);
  }
  return aliases;
}

async function start(directory) {
  const previous = process.env.NODE_V8_COVERAGE;
  process.env.NODE_V8_COVERAGE = directory;
  try {
    return await launch('desktop', { simulated: true });
  } finally {
    if (previous === undefined) delete process.env.NODE_V8_COVERAGE;
    else process.env.NODE_V8_COVERAGE = previous;
  }
}

// Exercise the real context bridge without a relay or account. A cancelled
// public read and a rejected non-string publication must reach the renderer.
async function checkPorts(page) {
  const [cancelled, rejected] = await page.evaluate(async () => {
    const data = new MessageChannel();
    const lifetime = new MessageChannel();
    const verify = new MessageChannel();
    function response(port) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('No desktop port reply')), 10000);
        port.onmessage = event => {
          clearTimeout(timer);
          resolve(event.data);
          port.close();
        };
      });
    }
    const replies = Promise.all([response(data.port1), response(verify.port1)]);
    window.postMessage({ type: 'wubl.relay.attach', owner: null }, location.origin, [data.port2, lifetime.port2]);
    window.postMessage({ type: 'wubl.verify.attach' }, location.origin, [verify.port2]);
    lifetime.port1.postMessage(null);
    verify.port1.postMessage(null);
    try { return await replies; } finally { lifetime.port1.close(); }
  });
  assert.equal(cancelled, null);
  assert.equal(rejected.error, 'publication verifier stopped');
}

// The sandboxed preload runs in a separate renderer isolate. Start its profiler
// before reloading the page and match the actual compiled source byte-for-byte.
async function preload(page, directory) {
  const file = join(resources, 'app', 'preload.cjs');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Debugger.enable');
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  await page.reload();
  await ready(page, 16);
  await checkPorts(page);
  const { result } = await cdp.send('Profiler.takePreciseCoverage');
  const sample = result.find(entry => entry.url.endsWith('preload.cjs'));
  assert(sample, 'Missing preload coverage from Electron');
  const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId: sample.scriptId });
  // Electron appends its parameter list after the file. The original source starts at offset zero.
  const code = scriptSource.replace(/\n\/\/# electronPreloadParameters=[\w,]+$/, '');
  assert(code === readFileSync(file, 'utf8'), 'Preload offsets do not match the packaged file');
  const data = { result: [{ ...sample, url: pathToFileURL(file).href }] };
  writeFileSync(join(directory, 'preload.json'), JSON.stringify(data));
}

export async function desktopCoverage(out, sources) {
  const directory = join(out, 'electron-v8');
  const aliases = packageFiles(sources);
  mkdirSync(directory, { recursive: true });
  const session = await start(directory);
  try {
    await ready(session.page, 16);
    await preload(session.page, directory);
    await session.app.evaluate(() => process.getBuiltinModule('node:v8').takeCoverage());
  } finally {
    await session.close();
  }
  const map = await nodeCoverage(directory, new Set(aliases.values()), aliases);
  for (const name of ['main.cjs', 'preload.cjs']) {
    const file = aliases.get(join(resources, 'app', name));
    assert(map.fileCoverageFor(file).toSummary().lines.covered, 'No mapped coverage from ' + name);
  }
  rmSync(directory, { recursive: true, force: true });
  return { map, version: session.version };
}
