// Install the packed npm tarballs into an empty project and use them the way a consumer would:
//   node scripts/release/npm.mjs --pack && node scripts/release/smoke.mjs
// Imports every export of every package in plain Node, then runs the `wubl` and
// `wubl-conformance` binaries. Fails on the first error.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IDS, ROOT, npmName, readJson } from './packages.mjs';

const tarballs = join(ROOT, '.release/tarballs');
const files = readdirSync(tarballs).filter((f) => f.endsWith('.tgz')).map((f) => join(tarballs, f));
if (files.length !== IDS.length) throw new Error(`expected ${IDS.length} tarballs in .release/tarballs, found ${files.length}`);

const app = mkdtempSync(join(tmpdir(), 'wubl-smoke-'));
try {
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'wubl-smoke', private: true, type: 'module' }));
  execFileSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', ...files], { cwd: app, stdio: 'inherit' });

  const specifiers = IDS.flatMap((id) => Object.keys(readJson(join(ROOT, '.release/npm', id, 'package.json')).exports)
    .map((key) => npmName(id) + key.slice(1)));
  const probe = specifiers.map((s) => `await import(${JSON.stringify(s)}).then((m) => console.log('  ✓ ${s}', Object.keys(m).length, 'exports'));`).join('\n');
  writeFileSync(join(app, 'probe.mjs'), probe);
  execFileSync(process.execPath, ['probe.mjs'], { cwd: app, stdio: 'inherit' });

  const run = (bin, args, expect) => {
    let code = 0;
    try { execFileSync(join(app, 'node_modules/.bin', bin), args, { cwd: app, stdio: 'pipe', env: { ...process.env, NO_COLOR: '1' } }); }
    catch (e) { code = e.status ?? 1; }
    if (code !== expect) throw new Error(`${bin} ${args.join(' ')} exited ${code}, expected ${expect}`);
    console.log(`  ✓ ${bin} ${args.join(' ')} (exit ${code})`);
  };
  run('wubl', ['--version'], 0);
  run('wubl', ['help'], 0);
  run('wubl-conformance', [], 2);
  console.log(`smoke ok: ${specifiers.length} entry points, 2 binaries`);
} finally {
  rmSync(app, { recursive: true, force: true });
}
