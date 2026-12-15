// Set the version of every published package (package.json and deno.json):
//   node scripts/release/version.mjs 0.2.0
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IDS, dir, readJson } from './packages.mjs';

const version = process.argv[2]?.replace(/^v/, '');
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('usage: node scripts/release/version.mjs <x.y.z>');
  process.exit(2);
}
for (const id of IDS) {
  for (const file of ['package.json', 'deno.json']) {
    const path = join(dir(id), file);
    const json = readJson(path);
    json.version = version;
    writeFileSync(path, JSON.stringify(json, null, 2) + '\n');
  }
}
console.log(`${IDS.length} packages → ${version}. Commit, then tag v${version} and push the tag.`);
