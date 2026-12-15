// The packages wubl publishes, in dependency order (a package comes after everything it imports).
// In the workspace and on JSR they are `@wubl/<id>`; on npm the `@wubl` scope belongs to
// someone else, so they publish as `@wubl.one/<id>`.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
export const IDS = ['protocol', 'sdk', 'shim', 'device', 'conformance', 'cvm', 'cli'];
export const JSR_SCOPE = '@wubl';
export const NPM_SCOPE = '@wubl.one';
export const REPO = 'sandwichfarm/wubl';

export const jsrName = (id) => `${JSR_SCOPE}/${id}`;
export const npmName = (id) => `${NPM_SCOPE}/${id}`;
export const dir = (id) => join(ROOT, 'packages', id);
export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
export const manifest = (id) => readJson(join(dir(id), 'package.json'));
export const denoManifest = (id) => readJson(join(dir(id), 'deno.json'));

/** `@wubl/<id>` (and subpaths) imported from code → `@wubl.one/<id>`, for the npm build only. */
const SPEC = new RegExp(`(\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\bimport\\s+|\\brequire\\s*\\(\\s*)(['"])${JSR_SCOPE}/(${IDS.join('|')})((?:/[^'"]*)?)\\2`, 'g');
export const toNpmSpecifiers = (code) => code.replace(SPEC, (_, kw, q, id, sub) => `${kw}${q}${npmName(id)}${sub}${q}`);
