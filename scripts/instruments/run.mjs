// Run a TypeScript script that imports device sources (which use TypeScript syntax Node's type
// stripping refuses, such as constructor parameter properties): bundle it with esbuild into
// node_modules/.cache and run it with the remaining arguments.
//
//   node scripts/instruments/run.mjs <script.ts> [args...]
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const [entry, ...args] = process.argv.slice(2);
if (!entry) { console.error('usage: node scripts/instruments/run.mjs <script.ts> [args...]'); process.exit(2); }
const cache = join(root, 'node_modules/.cache/wubl-instruments');
mkdirSync(cache, { recursive: true });
const out = join(cache, `${basename(entry).replace(/\.ts$/, '')}-${process.pid}.mjs`);
await build({ entryPoints: [resolve(entry)], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: out, external: ['playwright', 'esbuild'], logLevel: 'warning' });
process.argv = [process.argv[0], resolve(entry), ...args];
await import(pathToFileURL(out).href);
