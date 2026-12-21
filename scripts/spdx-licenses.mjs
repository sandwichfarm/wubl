// Writes apps/studio/src/licenses/spdx.json from SPDX's published licence list: every licence that is not
// deprecated, as [id, name, url]. The url is the licence's first https source (the issuer's own text), else its
// page on spdx.org, which carries the full text. Run with `pnpm licenses:update`; pass a downloaded licenses.json
// to work offline.
import { readFile, writeFile } from 'node:fs/promises';

const SOURCE = 'https://raw.githubusercontent.com/spdx/license-list-data/main/json/licenses.json';
const OUT = new URL('../apps/studio/src/licenses/spdx.json', import.meta.url);

const raw = process.argv[2] ? JSON.parse(await readFile(process.argv[2], 'utf8')) : await (await fetch(SOURCE)).json();
const tidy = (s) => s.replace(/\s+/g, ' ').trim();
const licenses = raw.licenses
  .filter((l) => !l.isDeprecatedLicenseId)
  .map((l) => [l.licenseId, tidy(l.name), (l.seeAlso ?? []).find((u) => u.startsWith('https://')) ?? `https://spdx.org/licenses/${l.licenseId}.html`])
  .sort((a, b) => a[0].localeCompare(b[0]));
await writeFile(OUT, JSON.stringify({ version: raw.licenseListVersion, released: raw.releaseDate, licenses }) + '\n');
console.log(`spdx.json: ${licenses.length} licences, list ${raw.licenseListVersion}`);
