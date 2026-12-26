// Install the packed npm tarballs into an empty project and use them the way a consumer would:
//   pnpm build:flow && node scripts/release/npm.mjs --pack && node scripts/release/smoke.mjs
// Check JS, strict consumer types, and both CLI entry points outside the development workspace.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IDS, ROOT, npmName, readJson } from './packages.mjs';

const tarballs = join(ROOT, '.release/tarballs');
const files = readdirSync(tarballs).filter((f) => f.endsWith('.tgz')).map((f) => join(tarballs, f));
if (files.length !== IDS.length) throw new Error(`expected ${IDS.length} tarballs in .release/tarballs, found ${files.length}`);

function exerciseExports(app) {
  const specifiers = IDS.flatMap((id) => Object.keys(readJson(join(app, 'node_modules', npmName(id), 'package.json')).exports)
    .map((key) => npmName(id) + key.slice(1)));
  const imports = specifiers.map(s => `await import(${JSON.stringify(s)});`).join('\n');
  const guest = `
import { runDevice } from '@wubl.one/device/flow';
runDevice({
  role: 'effect', name: 'Through', params: [], pages: [],
  create: () => ({ render(out, offset, frames, context) {
    if (context.input) out.set(context.input.subarray(2 * offset, 2 * (offset + frames)), 2 * offset);
  } }),
});
`;
  const consumer = `
import assert from 'node:assert/strict';
import { decodeAudioWork, encodeAudioWork, writeAudioResult } from '@wubl.one/protocol';
const pcm = new Float32Array([0.25, -0.75]);
const request = encodeAudioWork({ type: 'render', t0: 0, frames: 1, input: pcm, events: [], bpm: 120, playing: true });
const block = { ...request, output: new Uint8Array(request.outputBytes) };
const render = decodeAudioWork(block);
assert.deepEqual(render.input, pcm);
writeAudioResult(block, { ...render, type: 'block', pcm });
assert.deepEqual(new Float32Array(block.output.buffer), pcm);
`;
  mkdirSync(join(app, 'src'));
  writeFileSync(join(app, 'src/main.ts'), guest);
  writeFileSync(join(app, 'probe.ts'), imports + '\n' + consumer);
  execFileSync(process.execPath, [
    join(ROOT, 'node_modules/typescript/bin/tsc'), '--ignoreConfig', '--strict', '--module', 'NodeNext', '--target', 'ES2023',
    '--typeRoots', join(ROOT, 'node_modules/@types'), '--types', 'node', '--noEmit', 'probe.ts', 'src/main.ts',
  ], { cwd: app, stdio: 'inherit' });
  execFileSync(process.execPath, ['probe.ts'], { cwd: app, stdio: 'inherit' });
  console.log(`  ✓ ${specifiers.length} entry points with strict types`);
}

function exerciseFlow(app, run, { file, source, name, kind, selector }) {
  copyFileSync(join(ROOT, source, file), join(app, file));
  const digest = createHash('sha256').update(readFileSync(join(app, file))).digest('hex');
  const args = ['--flow', file, '--json'];
  for (const [bin, ...flags] of [['wubl', 'check'], ['wubl-conformance']]) {
    const report = JSON.parse(run(bin, [...flags, ...args]));
    assert.equal(report.ok, true);
    assert.equal(report.protocol, 'flow');
    assert.equal(report.artifact.sha256, digest);
    assert.equal(report.module.name, name);
  }
  const plan = JSON.parse(run('wubl', [
    'deploy', ...args, '--dry-run', '--relay', 'wss://relay.invalid', '--server', 'https://blob.invalid',
  ]));
  assert.equal(plan.dryRun, true);
  const [{ artifactHash, template }] = plan.manifests;
  assert.equal(artifactHash, digest);
  assert.equal(template.kind, kind);
  assert.deepEqual(template.tags.filter(([key]) => key === selector[0]), [selector]);
}

function exerciseCommands(app) {
  function run(bin, args, expect = 0) {
    const result = spawnSync(join(app, 'node_modules/.bin', bin), args, {
      cwd: app, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' },
    });
    const command = [bin, ...args].join(' ');
    assert.equal(result.status, expect, `${command}\n${result.stderr}\n${result.stdout}`);
    console.log(`  ✓ ${command} (exit ${expect})`);
    return result.stdout;
  }
  run('wubl', ['--version']);
  run('wubl', ['help']);
  run('wubl-conformance', [], 2);
  // A historical build must recognize the installed device/flow subpath under the npm scope.
  run('wubl', ['build', '.']);
  const legacy = JSON.parse(run('wubl', ['check', 'dist/device.html', '--no-upstream', '--json']));
  assert.equal(legacy.protocol, 'napplet');
  assert.equal(legacy.module.name, 'Through');
  exerciseFlow(app, run, {
    file: 'gain.html', source: 'tests/tooling/fixtures', name: 'Inline gain', kind: 35129, selector: ['T', 'flow'],
  });
  exerciseFlow(app, run, {
    file: 'acid.wasm', source: 'flow-guests/dist', name: 'acid', kind: 1063, selector: ['flow', 'wasm/1'],
  });
}

const app = mkdtempSync(join(tmpdir(), 'wubl-smoke-'));
try {
  // Match the Chromium revision installed by the workspace's Playwright.
  const playwright = readJson(join(ROOT, 'node_modules/playwright/package.json')).version;
  const pkg = { name: 'wubl-smoke', private: true, type: 'module', overrides: { playwright } };
  writeFileSync(join(app, 'package.json'), JSON.stringify(pkg));
  execFileSync('npm', ['install', '--prefer-offline', '--no-audit', '--no-fund', '--ignore-scripts', ...files], { cwd: app, stdio: 'inherit' });
  exerciseExports(app);
  exerciseCommands(app);
} finally {
  rmSync(app, { recursive: true, force: true });
}
