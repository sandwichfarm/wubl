// Check that every published package exists on JSR and is linked to this repository, which JSR's
// OIDC publishing from GitHub Actions needs:
//   node scripts/release/jsr-links.mjs            # warn only
//   node scripts/release/jsr-links.mjs --strict   # exit 1 on a problem (release.yml when publishing)
// Fix a problem on jsr.io: the package's Settings → GitHub repository → link sandwichfarm/wubl.
import { IDS, REPO, jsrName } from './packages.mjs';

const strict = process.argv.includes('--strict');
const problems = [];
for (const id of IDS) {
  const name = jsrName(id);
  const [scope, pkg] = name.slice(1).split('/');
  const res = await fetch(`https://api.jsr.io/scopes/${scope}/packages/${pkg}`);
  if (res.status === 404) { problems.push(`${name} does not exist on JSR (create it at https://jsr.io/new)`); continue; }
  if (!res.ok) { problems.push(`${name}: JSR answered ${res.status}`); continue; }
  const repo = (await res.json()).githubRepository;
  const linked = repo ? `${repo.owner}/${repo.name}` : null;
  if (linked !== REPO) problems.push(`${name} is linked to ${linked ?? 'no repository'}, not ${REPO} (https://jsr.io/${name}/settings)`);
  else console.log(`✓ ${name} → ${REPO}`);
}
for (const p of problems) console.log(`${strict ? '::error::' : '::warning::'}${p}`);
if (strict && problems.length) process.exit(1);
