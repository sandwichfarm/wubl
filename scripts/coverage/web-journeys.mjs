// Test-only builds use separate mappings. The optional profile also observes
// two instrument journeys, including their original underrun assertions.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { mergeScriptCovs } from '@bcoe/v8-coverage';
import { digest } from './web-guests.mjs';
import { guestScript } from './web-frame-targets.mjs';
import { fixtureNames, fixtureTarget, fixtureMap, prepareFixtures } from './web-fixtures.mjs';
import { controls } from '../../tests/coverage/studio/paths.mjs';
import { journeyCommand } from '../studio-journeys.mjs';

const journeys = [
  'settings', 'agent-chat', 'agent-delegation', 'agent-proposals', 'chat-actions',
  'interactions', 'arrange', 'library', 'samples', 'mix-tools', 'agent',
  'audio', 'sound', 'push', 'torus', 'web-modules', 'site',
];
const extra = [
  'keystore', 'agent-passkey', 'chatgpt-plan', 'levels', 'timeline-zoom', 'chat-ux',
  'composition-memory', 'live-listening', 'conversations-file', 'song-file',
  'mixer', 'routing', 'export-dialog', 'export-failure', 'op1', 'prism', 'web-actions',
  ...controls.keys(),
];
const additional = {
  'web-modules': 'tests/coverage/web-modules.mjs', site: 'tests/site/check.mjs',
  'flow-studio': 'tests/e2e/flow-studio.mjs',
  'flow-acid': 'tests/e2e/flow-acid.mjs',
  'flow-authoring': 'tests/e2e/flow-authoring.mjs',
  'flow-history': 'tests/e2e/flow-history.mjs',
  'web-actions': 'tests/coverage/web-actions.mjs',
  'chatgpt-plan': 'tests/e2e/chatgpt-plan.mjs',
};
export const flowJourneys = [
  'flow-studio', 'flow-acid', 'flow-authoring', 'flow-history', 'controls-flow',
  'torus', 'controls-torus', 'web-modules', 'site',
];
const expanded = [...new Set([...journeys, ...extra, ...fixtureNames, ...flowJourneys])];

async function previewPort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  socket.close();
  await once(socket, 'close');
  return String(port);
}

export function torusArtifact(device, released) {
  assert(device?.html && digest(device.html) === device.hash, 'Invalid Torus registry hash');
  if (released) assert.equal(digest(released), device.hash, 'Torus artifact differs from bundled source');
  return device.html;
}

function fixture({ root, directory, sandbox, devices, names, diagnostic }) {
  // Some journeys always write screenshots. Give them a private workspace,
  // preview server, downloads and docs tree outside the checkout.
  const source = file => join(root, file);
  const target = file => join(sandbox, file);
  cpSync(source('tests/e2e'), target('tests/e2e'), { recursive: true });
  for (const dir of ['apps/studio/test', 'apps/desktop', 'docs/screenshots', 'tests/coverage']) {
    mkdirSync(target(dir), { recursive: true });
  }
  for (const file of ['apps/studio/package.json', 'apps/studio/test/preview.mjs', 'apps/desktop/mcp.cjs']) {
    copyFileSync(source(file), target(file));
  }
  const { packageManager } = JSON.parse(readFileSync(source('package.json'), 'utf8'));
  if (names.includes('prism')) {
    mkdirSync(target('devices/prism/src'), { recursive: true });
    for (const file of ['devices/prism/src/params.ts', 'devices/prism/src/presets.ts']) copyFileSync(source(file), target(file));
  }
  if (names.includes('torus')) {
    const file = 'devices/torus/dist/device.html';
    const device = devices.find(device => device.id === 'torus');
    // The diagnostic registry exists only in memory. Give the fixture the same
    // checked document as its iframe without replacing the release artifact.
    const html = torusArtifact(device, diagnostic ? null : readFileSync(source(file)));
    mkdirSync(target('devices/torus/dist'), { recursive: true });
    writeFileSync(target(file), html);
  }
  if (names.includes('web-modules')) {
    const instruments = ['modules', 'controls', 'torus', 'torus-gestures', 'prism'];
    for (const control of instruments) {
      const file = 'tests/coverage/web-' + control + '.mjs';
      copyFileSync(source(file), target(file));
    }
  }
  const session = names.includes('web-actions') || names.some(name => controls.has(name));
  if (session) {
    for (const path of [
      'tests/coverage/studio', 'tests/parity/actions', 'tests/parity/upgrade',
      'tests/parity/instrument.mjs', additional['web-actions'],
      'apps/studio/test/fixtures/reporter-module.js', 'apps/desktop/test/session.mjs',
      'apps/desktop/server.cjs', 'apps/desktop/paths.mjs',
    ]) cpSync(source(path), target(path), { recursive: true });
  }
  const modules = devices.map(({ id, role, protocol, projection, html, hash, title }) => {
    const source = id === 'skin' || id === 'fx-convolve' ? { address: id, protocol, projection, html, hash, title } : undefined;
    return { id, role, source };
  });
  writeFileSync(target('tests/coverage/devices.json'), JSON.stringify(modules));
  writeFileSync(target('package.json'), JSON.stringify({ private: true, type: 'module', packageManager }));
  writeFileSync(target('pnpm-workspace.yaml'), 'packages:\n  - apps/studio\n');
  // The packaged session adapter also imports the process observer.
  for (const dir of ['node_modules', 'apps/studio/src', 'packages', 'tests/bench']) {
    symlinkSync(source(dir), target(dir), 'junction');
  }
  if (names.some(name => fixtureNames.includes(name))) prepareFixtures(root, sandbox);
  else symlinkSync(source('apps/studio/node_modules'), target('apps/studio/node_modules'), 'junction');
  symlinkSync(directory, target('apps/studio/dist'), 'junction');
  // Resolve the copied adapter and its imports before the first browser starts.
  if (session) return import(pathToFileURL(target('apps/desktop/test/session.mjs')).href);
}

function composeSite(root, sandbox, home) {
  // Use the ordinary site composition script and test, both confined to the
  // fixture. Their dist-site directory is always outside the release build.
  mkdirSync(join(sandbox, 'scripts'));
  copyFileSync(join(root, 'scripts/build-site.mjs'), join(sandbox, 'scripts/build-site.mjs'));
  cpSync(join(root, 'tests/site'), join(sandbox, 'tests/site'), { recursive: true });
  cpSync(home, join(sandbox, 'apps/web/dist'), { recursive: true });
  execFileSync(process.execPath, ['scripts/build-site.mjs'], { cwd: sandbox });
}

function merge(samples, key, script) {
  const previous = samples.get(key);
  samples.set(key, previous ? mergeScriptCovs([previous, script]) : script);
}

function addAsset({ directory, hashes, collected }, path, hash, script) {
  if (!hashes.has(path)) hashes.set(path, digest(readFileSync(join(directory, path))));
  assert.equal(hash, hashes.get(path), 'Profile source differs from the built asset ' + path);
  merge(collected, path, script);
}

export function mergeSnapshots(target) {
  const { snapshots, guests, production } = target;
  const seen = new Set();
  for (const file of readdirSync(snapshots)) {
    const scripts = JSON.parse(gunzipSync(readFileSync(join(snapshots, file))));
    for (const profile of scripts) {
      const { hash, ...script } = profile;
      if (guestScript(profile)) {
        merge(guests, hash, script);
        continue;
      }
      const { pathname: path, port } = new URL(script.url);
      if (!/^\/assets\/[\w.-]+\.js$/.test(path)) continue;
      addAsset(production?.port === port ? production : target, path, hash, script);
      seen.add(path);
    }
  }
  assert(seen.size > 0, 'Journey closed without recording application scripts');
  return seen.size;
}

async function run({ sandbox, out, name }) {
  const snapshots = join(sandbox, 'snapshots');
  mkdirSync(snapshots);
  const start = performance.now();
  const port = await previewPort();
  const env = {
    ...process.env, WUBL_V8_SNAPSHOTS: snapshots, WUBL_ROOT: sandbox,
    WUBL_SHOTS: '0', WUBL_PORT: port, SITE_PORT: port, WUBL_SOFTWARE: '1', WUBL_TEST_HIDDEN: '1', WUBL_TEST_CLOCK: '1',
  };
  for (const key of ['WUBL_TEST_URL', 'WUBL_MEMORY_SHOT', 'WUBL_SHOT_NAME', 'WUBL_DIST', 'WUBL_OLD_DIST', 'WUBL_DEBUG_SHOTS', 'WUBL_BEFORE']) delete env[key];
  if (name === 'viewport') env.WUBL_E2E_PORT = await previewPort();
  if (name.startsWith('flow-')) {
    env.WUBL_DIST = join(sandbox, 'apps/studio/dist');
    env.WUBL_ENGINES = 'chromium';
  }
  // Keep the 43 consecutive local relay ports below the usual ephemeral
  // port range so the preview server cannot land inside the relay pool.
  if (fixtureNames.includes(name)) env.WUBL_RELAY_BASE = String(18000 + (process.pid % 100) * 128);
  const log = join(out, name + '.log');
  const fd = openSync(log, 'w');
  try {
    const command = additional[name] ? [additional[name]] : journeyCommand(name);
    const argv = ['--import', import.meta.resolve('./web-cdp.mjs'), ...command];
    const result = spawnSync(process.execPath, argv, { cwd: sandbox, env, stdio: ['ignore', fd, fd] });
    if (result.error) throw result.error;
    if (result.signal) throw Error(name + ' ended on ' + result.signal + '. See ' + log);
    return { snapshots, port, status: result.status, seconds: (performance.now() - start) / 1000 };
  } finally {
    closeSync(fd);
  }
}

export async function collectJourneys({ root, directory, home, out, devices, sources, extended, diagnostic, names = extended ? expanded : journeys }) {
  const known = execFileSync(process.execPath, ['scripts/studio-journeys.mjs', '--list'], { cwd: root, encoding: 'utf8' });
  const sandbox = mkdtempSync(join(tmpdir(), 'wubl-journeys-'));
  const guests = new Map(), results = [];
  const groups = new Map();
  const studio = { directory, hashes: new Map(), collected: new Map(), guests };
  const site = { directory: home, hashes: new Map(), collected: new Map(), guests };
  try {
    await fixture({ root, directory, sandbox, devices, names, diagnostic });
    mkdirSync(out, { recursive: true });
    for (const name of names) {
      assert(expanded.includes(name) && (Object.hasOwn(additional, name) || known.includes(journeyCommand(name).join(' '))),
        'Unknown static journey ' + name);
      if (name === 'site') composeSite(root, sandbox, home);
      const { snapshots, port, status, seconds } = await run({ sandbox, out, name });
      // Discard failed runs. Keep testing the other journeys and surface each
      // failure in the aggregate report and exit code.
      let target = name === 'site' ? site : studio;
      if (status === 0 && fixtureNames.includes(name)) target = fixtureTarget({ sandbox, name, port, groups, guests });
      const production = name === 'viewport' ? { ...studio, port } : null;
      const scripts = status === 0 ? mergeSnapshots({ ...target, snapshots, production }) : 0;
      results.push({ name, status, seconds, scripts });
      rmSync(snapshots, { recursive: true, force: true });
    }
    const fixtures = await fixtureMap(root, sources, groups);
    const profile = target => ({ realm: 'page', result: [...target.collected.values()] });
    return { results, guests, profile: profile(studio), site: profile(site), fixtures };
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}
