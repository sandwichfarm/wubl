// Stage the npm packages: node scripts/release/npm.mjs [--pack] [--version x.y.z]
//
// The workspace packages export TypeScript source (`./src/*.ts`), which JSR publishes as is
// but Node will not run from node_modules. For npm each package is compiled into
// `.release/npm/<id>` (dist/*.js + dist/*.d.ts), renamed from `@wubl/<id>` to `@wubl.one/<id>`,
// and its imports of other wubl packages are rewritten to match. `--pack` also writes a
// tarball per package into `.release/tarballs` (used by the smoke test and CI). `--version`
// stages under another version without touching the workspace (the one-time npm bootstrap in
// docs/releasing.md).
//
// Publishing happens in .github/workflows/release.yml, from these staged directories.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { IDS, NPM_SCOPE, REPO, ROOT, dir, manifest, npmName, readJson, toNpmSpecifiers } from './packages.mjs';

const OUT = join(ROOT, '.release/npm');
const TARBALLS = join(ROOT, '.release/tarballs');
const pack = process.argv.includes('--pack');
const versionArg = process.argv.indexOf('--version');
const override = versionArg > 0 ? process.argv[versionArg + 1] : undefined;
if (versionArg > 0 && !override) throw new Error('--version needs a value');
const tsc = join(ROOT, 'node_modules/typescript/bin/tsc');

rmSync(join(ROOT, '.release'), { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const walk = (d) => readdirSync(d).filter((f) => f !== 'node_modules').flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
/** `./src/a/b.ts` → `./dist/a/b` (no extension). */
const distBase = (srcPath) => srcPath.replace(/^\.\/src\//, './dist/').replace(/\.ts$/, '');

/** tsconfig `paths` for every staged package, under both scopes, from each export key to its .d.ts. */
function siblingPaths(from) {
  const paths = {};
  for (const id of IDS) {
    const staged = join(OUT, id);
    if (!existsSync(join(staged, 'package.json'))) continue;
    for (const [key, entry] of Object.entries(readJson(join(staged, 'package.json')).exports)) {
      const target = [relative(from, join(staged, entry.types))];
      for (const name of [`@wubl/${id}`, npmName(id)]) paths[name + key.slice(1)] = target;
    }
  }
  return paths;
}

for (const id of IDS) {
  const src = dir(id);
  const pkg = { ...manifest(id), ...(override ? { version: override } : {}) };
  const out = join(OUT, id);
  mkdirSync(out, { recursive: true });
  // While compiling, let the staged package (and the packages after it, through its declarations)
  // resolve its npm dependencies from the workspace install.
  symlinkSync(join(src, 'node_modules'), join(out, 'node_modules'), 'dir');

  // Compile src/ (tests excluded) to dist/: JS with relative `.ts` imports rewritten to `.js`, plus declarations.
  const tsconfig = join(out, 'tsconfig.json');
  writeFileSync(tsconfig, JSON.stringify({
    extends: relative(out, join(ROOT, 'tsconfig.base.json')),
    compilerOptions: {
      noEmit: false, declaration: true, rewriteRelativeImportExtensions: true, outDir: 'dist', rootDir: relative(out, join(src, 'src')),
      types: ['node'], resolveJsonModule: true, sourceMap: false,
      // Sibling wubl packages resolve to their already-staged declarations (IDS is in dependency
      // order), so only this package's own sources are compiled and emitted.
      paths: siblingPaths(out),
    },
    include: [relative(out, join(src, 'src/**/*.ts'))],
    exclude: [relative(out, join(src, 'src/**/*.test.ts'))],
  }, null, 2));
  execFileSync(process.execPath, [tsc, '-p', tsconfig], { stdio: 'inherit', cwd: out });
  rmSync(tsconfig);

  for (const file of walk(join(out, 'dist'))) {
    if (/\.(js|d\.ts)$/.test(file)) writeFileSync(file, toNpmSpecifiers(readFileSync(file, 'utf8')));
  }

  // Bins import ../src/*.ts; point them at ../dist/*.js.
  const bin = {};
  for (const [name, path] of Object.entries(pkg.bin ?? {})) {
    const code = readFileSync(join(src, path), 'utf8').replace(/'\.\.\/src\/([^']+)\.ts'/g, "'../dist/$1.js'");
    mkdirSync(join(out, 'bin'), { recursive: true });
    writeFileSync(join(out, path), code, { mode: 0o755 });
    bin[name] = path;
  }

  const exports = {};
  for (const [key, path] of Object.entries(pkg.exports)) {
    const base = distBase(path);
    exports[key] = { types: `${base}.d.ts`, default: `${base}.js` };
  }

  const deps = (record) => record && Object.fromEntries(Object.entries(record).map(([name, range]) => {
    if (!String(range).startsWith('workspace:')) return [name, range];
    const dep = name.replace(/^@wubl\//, '');
    if (!IDS.includes(dep)) throw new Error(`${pkg.name} depends on ${name}, which is not published`);
    return [npmName(dep), pkg.version];
  }));

  const published = {
    name: npmName(id),
    version: pkg.version,
    description: pkg.description ?? `wubl ${id}`,
    license: 'MIT',
    type: 'module',
    homepage: 'https://docs.wubl.one/dev/',
    repository: { type: 'git', url: `git+https://github.com/${REPO}.git`, directory: `packages/${id}` },
    bugs: { url: `https://github.com/${REPO}/issues` },
    keywords: ['wubl', 'napplet', 'nostr', 'audio', 'daw'],
    ...(Object.keys(bin).length ? { bin } : {}),
    exports,
    files: ['dist', ...(Object.keys(bin).length ? ['bin'] : []), 'README.md', 'LICENSE'],
    ...(pkg.dependencies ? { dependencies: deps(pkg.dependencies) } : {}),
    ...(pkg.peerDependencies ? { peerDependencies: pkg.peerDependencies } : {}),
    ...(pkg.peerDependenciesMeta ? { peerDependenciesMeta: pkg.peerDependenciesMeta } : {}),
    publishConfig: { access: 'public' },
  };
  writeFileSync(join(out, 'package.json'), JSON.stringify(published, null, 2) + '\n');
  cpSync(join(ROOT, 'LICENSE'), join(out, 'LICENSE'));
  if (existsSync(join(src, 'README.md'))) cpSync(join(src, 'README.md'), join(out, 'README.md'));

  console.log(`staged ${published.name}@${published.version} → ${relative(ROOT, out)}`);
}

for (const id of IDS) rmSync(join(OUT, id, 'node_modules'));

if (pack) {
  mkdirSync(TARBALLS, { recursive: true });
  for (const id of IDS) {
    execFileSync('npm', ['pack', '--pack-destination', TARBALLS, '--silent'], { cwd: join(OUT, id), stdio: ['ignore', 'inherit', 'inherit'] });
  }
  console.log(`packed ${IDS.length} tarballs (${NPM_SCOPE}) → ${relative(ROOT, TARBALLS)}`);
}
