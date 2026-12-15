// Check the published packages agree with each other before a release:
//   node scripts/release/check.mjs [vX.Y.Z]
// - package.json and deno.json have the same name, version and exports;
// - every published package has the same version (they release together);
// - with a tag argument, that version is the tag's;
// - a published package only depends on other published packages from the workspace.
import { IDS, denoManifest, jsrName, manifest } from './packages.mjs';

const tag = process.argv[2]?.replace(/^refs\/tags\//, '');
const errors = [];
const versions = new Set();

for (const id of IDS) {
  const pkg = manifest(id);
  const deno = denoManifest(id);
  const name = jsrName(id);
  if (pkg.name !== name) errors.push(`packages/${id}/package.json: name is ${pkg.name}, expected ${name}`);
  if (deno.name !== name) errors.push(`packages/${id}/deno.json: name is ${deno.name}, expected ${name}`);
  if (pkg.version !== deno.version) errors.push(`packages/${id}: package.json ${pkg.version} != deno.json ${deno.version}`);
  if (JSON.stringify(pkg.exports) !== JSON.stringify(deno.exports)) errors.push(`packages/${id}: exports differ between package.json and deno.json`);
  if (deno.license !== 'MIT') errors.push(`packages/${id}/deno.json: license must be MIT`);
  versions.add(pkg.version);
  for (const [dep, range] of Object.entries({ ...pkg.dependencies, ...pkg.peerDependencies })) {
    if (String(range).startsWith('workspace:') && !IDS.includes(dep.replace(/^@wubl\//, ''))) {
      errors.push(`packages/${id}: depends on ${dep}, which is not published`);
    }
  }
}

if (versions.size !== 1) errors.push(`versions differ: ${[...versions].join(', ')} (run node scripts/release/version.mjs <version>)`);
const [version] = versions;
if (tag && tag !== `v${version}`) errors.push(`tag ${tag} does not match package version ${version}`);

if (errors.length) {
  for (const e of errors) console.error(`✗ ${e}`);
  process.exit(1);
}
console.log(`✓ ${IDS.length} packages at ${version}${tag ? ` (tag ${tag})` : ''}`);
