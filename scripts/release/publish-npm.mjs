// Publish the staged npm packages (.release/npm/<id>, from scripts/release/npm.mjs) in dependency
// order. A version that is already on npm is skipped, so a failed release can be re-run.
// A prerelease version (x.y.z-…) goes to the `next` dist-tag instead of `latest`.
//
// In CI this authenticates with npm trusted publishing (OIDC): no token, and provenance is added
// automatically. See .github/workflows/release.yml.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { IDS, ROOT, readJson } from './packages.mjs';

const dry = process.argv.includes('--dry-run');

for (const id of IDS) {
  const cwd = join(ROOT, '.release/npm', id);
  const { name, version } = readJson(join(cwd, 'package.json'));
  let published = false;
  try {
    published = execFileSync('npm', ['view', `${name}@${version}`, 'version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === version;
  } catch { /* E404: not published yet */ }
  if (published) {
    console.log(`– ${name}@${version} is already on npm, skipping`);
    continue;
  }
  const args = ['publish', '--access', 'public', ...(version.includes('-') ? ['--tag', 'next'] : []), ...(dry ? ['--dry-run'] : [])];
  console.log(`› npm ${args.join(' ')}  (${name}@${version})`);
  execFileSync('npm', args, { cwd, stdio: 'inherit' });
}
