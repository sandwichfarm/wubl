// Bring everything that carries the release version into line, after `changeset version`:
//   pnpm release:version          # changeset version, then this script
//   node scripts/release/version.mjs [x.y.z]
//
// Changesets bumps the package.json files of the fixed group (.changeset/config.json) and writes
// their CHANGELOG.md files. This script then:
// - copies the version into each published package's deno.json (JSR reads it from there);
// - copies it into apps/desktop (outside the pnpm workspace; the desktop app's version comes
//   from its package.json);
// - adds the release's section to the root CHANGELOG.md, gathered from the package changelogs
//   (the GitHub release notes are read from there; see notes.mjs).
//
// With a version argument it first sets that version on the published packages by hand,
// without changesets (for a prerelease or a fix-up).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IDS, ROOT, dir, manifest, readJson } from './packages.mjs';
import { CHANGELOG, collect, render, section } from './changelog.mjs';

const writeJson = (path, json) => writeFileSync(path, JSON.stringify(json, null, 2) + '\n');
const set = (path, version) => { const json = readJson(path); json.version = version; writeJson(path, json); };

const arg = process.argv[2]?.replace(/^v/, '');
if (arg !== undefined && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(arg)) {
  console.error('usage: node scripts/release/version.mjs [x.y.z]');
  process.exit(2);
}
if (arg) for (const id of IDS) set(join(dir(id), 'package.json'), arg);

const version = manifest(IDS[0]).version;
for (const id of IDS) set(join(dir(id), 'deno.json'), version);

const desktop = join(ROOT, 'apps/desktop');
set(join(desktop, 'package.json'), version);
const lock = readJson(join(desktop, 'package-lock.json'));
lock.version = version;
lock.packages[''].version = version;
writeJson(join(desktop, 'package-lock.json'), lock);

const root = existsSync(CHANGELOG) ? readFileSync(CHANGELOG, 'utf8') : '';
if (section(root, version) === undefined) {
  const entries = collect(version);
  if (entries.length) {
    const head = '# Changelog\n\nOne version for the whole of wubl: the studio, the desktop app and the packages on JSR (`@wubl/*`) and npm (`@wubl.one/*`). Each package also keeps its own CHANGELOG.md.\n';
    const rest = root.startsWith('# Changelog') ? root.slice(root.indexOf('\n## ') + 1 || root.length) : '';
    writeFileSync(CHANGELOG, `${head}\n## ${version}\n\n${render(entries).trimEnd()}\n${rest ? '\n' + rest.trimEnd() + '\n' : ''}`);
  }
}

console.log(`${IDS.length} packages, deno.json and apps/desktop → ${version}. The tag is v${version}.`);
