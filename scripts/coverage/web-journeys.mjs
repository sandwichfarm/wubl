// Only journeys that use the existing static distribution belong in this profile.
// Performance trials run uninstrumented, and e2e-mode builds have different mappings.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { mergeScriptCovs } from '@bcoe/v8-coverage';
import { digest } from './web-guests.mjs';

const journeys = [
  'settings', 'agent-chat', 'agent-delegation', 'agent-proposals', 'chat-actions',
  'interactions', 'arrange', 'library', 'samples', 'mix-tools', 'agent',
  'audio', 'sound', 'push', 'torus', 'web-modules', 'site',
];
const additional = { 'web-modules': 'tests/coverage/web-modules.mjs', site: 'tests/site/check.mjs' };

async function previewPort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  socket.close();
  await once(socket, 'close');
  return String(port);
}

function fixture({ root, directory, sandbox, devices, names }) {
  // Some journeys always write screenshots. Give them a private workspace,
  // preview server, downloads and docs tree outside the checkout.
  const source = file => join(root, file);
  const target = file => join(sandbox, file);
  cpSync(source('tests/e2e'), target('tests/e2e'), { recursive: true });
  for (const dir of ['apps/studio/test', 'apps/studio/src/agent', 'apps/desktop', 'docs/screenshots', 'tests/coverage']) {
    mkdirSync(target(dir), { recursive: true });
  }
  for (const file of ['apps/studio/package.json', 'apps/studio/test/preview.mjs', 'apps/studio/src/agent/prompt.ts', 'apps/desktop/mcp.cjs']) {
    copyFileSync(source(file), target(file));
  }
  const { packageManager } = JSON.parse(readFileSync(source('package.json'), 'utf8'));
  if (names.includes('torus')) {
    const file = 'devices/torus/dist/device.html';
    const html = devices.find(device => device.id === 'torus')?.html;
    assert(html && digest(html) === digest(readFileSync(source(file))), 'Torus artifact differs from bundled source');
    mkdirSync(target('devices/torus/dist'), { recursive: true });
    copyFileSync(source(file), target(file));
  }
  copyFileSync(source('tests/coverage/web-modules.mjs'), target('tests/coverage/web-modules.mjs'));
  writeFileSync(target('tests/coverage/devices.json'), JSON.stringify(devices.map(({ id, role }) => ({ id, role }))));
  writeFileSync(target('package.json'), JSON.stringify({ private: true, type: 'module', packageManager }));
  writeFileSync(target('pnpm-workspace.yaml'), 'packages:\n  - apps/studio\n');
  for (const dir of ['node_modules', 'apps/studio/node_modules']) {
    symlinkSync(source(dir), target(dir), 'junction');
  }
  symlinkSync(directory, target('apps/studio/dist'), 'junction');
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

export function mergeSnapshots({ directory, snapshots, hashes, collected, guests }) {
  const seen = new Set();
  for (const file of readdirSync(snapshots)) {
    const scripts = JSON.parse(gunzipSync(readFileSync(join(snapshots, file))));
    for (const { hash, ...script } of scripts) {
      if (script.url === 'about:srcdoc') {
        merge(guests, hash, script);
        continue;
      }
      const path = new URL(script.url).pathname;
      if (!/^\/assets\/[\w.-]+\.js$/.test(path)) continue;
      if (!hashes.has(path)) hashes.set(path, digest(readFileSync(join(directory, path))));
      assert.equal(hash, hashes.get(path), 'Profile source differs from the built asset ' + path);
      merge(collected, path, script);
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
  const log = join(out, name + '.log');
  const fd = openSync(log, 'w');
  try {
    const script = additional[name] ?? 'tests/e2e/' + name + '.mjs';
    const argv = ['--import', import.meta.resolve('./web-cdp.mjs'), script];
    const result = spawnSync(process.execPath, argv, { cwd: sandbox, env, stdio: ['ignore', fd, fd] });
    if (result.error) throw result.error;
    if (result.signal) throw Error(name + ' ended on ' + result.signal + '. See ' + log);
    return { snapshots, status: result.status, seconds: (performance.now() - start) / 1000 };
  } finally {
    closeSync(fd);
  }
}

export async function collectJourneys({ root, directory, home, out, devices, names = journeys }) {
  const known = execFileSync(process.execPath, ['scripts/studio-journeys.mjs', '--list'], { cwd: root, encoding: 'utf8' });
  const sandbox = mkdtempSync(join(tmpdir(), 'wubl-journeys-'));
  const guests = new Map(), results = [];
  const studio = { directory, hashes: new Map(), collected: new Map(), guests };
  const site = { directory: home, hashes: new Map(), collected: new Map(), guests };
  try {
    fixture({ root, directory, sandbox, devices, names });
    mkdirSync(out, { recursive: true });
    for (const name of names) {
      assert(journeys.includes(name) && (Object.hasOwn(additional, name) || known.includes('tests/e2e/' + name + '.mjs')),
        'Unknown static journey ' + name);
      if (name === 'site') composeSite(root, sandbox, home);
      const { snapshots, status, seconds } = await run({ sandbox, out, name });
      // Discard failed runs. Keep testing the other journeys and surface each
      // failure in the aggregate report and exit code.
      const target = name === 'site' ? site : studio;
      const scripts = status === 0 ? mergeSnapshots({ ...target, snapshots }) : 0;
      results.push({ name, status, seconds, scripts });
      rmSync(snapshots, { recursive: true, force: true });
    }
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
  const profile = target => ({ realm: 'page', result: [...target.collected.values()] });
  return { results, guests, profile: profile(studio), site: profile(site) };
}
