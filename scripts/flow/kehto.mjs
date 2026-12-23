// Reproduce both pnpm patches from the pinned Kehto release and FLOW branch.
// Run after building the upstream packages. See scripts/flow/README.md.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [checkout, stock] = process.argv.slice(2);
assert(checkout && stock, 'Expected a built kehto/web checkout and the unpatched packages directory');
const revision = '653292c9bab2073ea863dced443a77f5357cbb91';
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
assert.equal(git('rev-parse', 'HEAD'), revision, 'Check out the pinned Kehto source before building');
assert.equal(git('status', '--porcelain', '--untracked-files=normal'), '', 'Use a clean upstream checkout');
const versions = { runtime: '0.33.0', shell: '0.40.0' };
const read = file => readFileSync(file, 'utf8');
const readPackage = dir => JSON.parse(read(join(dir, 'package.json')));
const files = dir => readdirSync(dir).filter(name => name.endsWith('.js') || name.endsWith('.d.ts')).sort();

function change(source, from, to) {
  assert.equal(source.split(from).length, 2, 'Expected exactly one occurrence of ' + from);
  return source.replace(from, () => to);
}

// The only downstream addition. The factory has no free references to the
// host. The getter returns a listener for a flow the guest already holds.
// Leave the grant set, namespace keys and the authenticated transport intact.
function compatibility(source) {
  const script = buildSync({
    stdin: { contents: "export { legacyDeviceApi } from './packages/sdk/src/legacy.ts'", resolveDir: root },
    bundle: true, write: false, format: 'esm', target: 'es2023',
  }).outputFiles[0].text;
  const adapter = change(script, 'export {\n  legacyDeviceApi\n};', 'return legacyDeviceApi;');
  assert(!/<\/script|^import\b|^export\b|\bpostMessage\b/im.test(adapter));
  const setup = [
    '  let legacy;',
    '  function olderGuest() {',
    ...adapter.trim().split('\n').map(line => line && '    ' + line),
    '  }',
  ].join('\n');
  const guard = '  function guardNappletNamespace(namespace) {';
  const proxy = '    return new Proxy(namespace, {';
  return change(change(source, guard, setup + '\n' + guard), proxy, [
    proxy,
    '      get(obj, name, receiver) {',
    '        if (name === "inc" && flow && !allowed.has("inc")) return legacy ??= olderGuest()(flow);',
    '        return Reflect.get(obj, name, receiver);',
    '      },',
  ].join('\n'));
}

// tsup hashes a chunk's full build graph. Match the first source module
// so unchanged modules do not appear in the patch as deleted and re-added.
function names(before, after) {
  const sources = dir => new Map(files(dir).map(name => {
    if (!name.startsWith('chunk-')) return [name, name];
    const label = read(join(dir, name)).match(/^\/\/ src\/.+$/m)?.[0];
    assert(label, 'Cannot identify chunk ' + name);
    return [label, name];
  }));
  const original = sources(before);
  const updated = sources(after);
  assert.deepEqual(new Set(updated.keys()), new Set(original.keys()));
  assert.equal(original.size, files(before).length);
  assert.equal(updated.size, files(after).length);
  return new Map(Array.from(updated, ([source, current]) => [current, original.get(source)]));
}

function patch(pkg, version) {
  const published = resolve(stock, pkg);
  const edited = resolve(checkout, 'packages', pkg);
  for (const dir of [published, edited]) {
    const info = readPackage(dir);
    assert.equal(info.name, '@kehto/' + pkg);
    assert.equal(info.version, version);
  }
  const cwd = mkdtempSync(join(tmpdir(), 'flow-package-'));
  try {
    for (const folder of ['a', 'b']) mkdirSync(join(cwd, folder, 'dist'), { recursive: true });
    const chunks = names(join(published, 'dist'), join(edited, 'dist'));
    for (const [current, original] of chunks) {
      const file = 'dist/' + original;
      const base = read(join(published, file));
      let code = read(join(edited, 'dist', current));
      for (const [from, to] of chunks) if (from !== to) code = code.replaceAll(from, to);
      if (pkg === 'shell' && original === 'index.js') code = compatibility(code);
      if (code !== base) code = code.replace(/\n\/\/# sourceMappingURL=.+$/, '');
      writeFileSync(join(cwd, 'a', file), base);
      writeFileSync(join(cwd, 'b', file), code);
    }
    const diff = spawnSync('git', ['diff', '--no-index', '--no-prefix', '--no-color', '--no-ext-diff', 'a', 'b'],
      { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    assert.equal(diff.status, 1, diff.stderr);
    const target = resolve(root, 'patches/@kehto__' + pkg + '@' + version + '.patch');
    writeFileSync(target, diff.stdout.replace(/^ $/gm, ''));
    execFileSync('git', ['apply', '--check', target], { cwd: join(cwd, 'a') });
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}

for (const [name, version] of Object.entries(versions)) patch(name, version);
