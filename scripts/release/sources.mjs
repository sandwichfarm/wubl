// Both registries use the same package-local copy of the FLOW modules the package imports.
// Follow type-only and lazy imports too, including the generated browser workers and interpreter.
import assert from 'node:assert/strict';
import { globSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import ts from 'typescript';
import { ROOT, dir, manifest, readJson } from './packages.mjs';

const FLOW = '@sandwichfarm/flow';
const vendor = join(ROOT, 'vendor/flow');
const flowExports = readJson(join(vendor, 'package.json')).exports;
const roots = [ROOT, realpathSync(vendor)];
const notices = 'FLOW-NOTICES.md';

function write(file, code) {
  assert.ok(!roots.some(root => code.includes(root)), `Local checkout path in ${file}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, code);
}

function localImports(code, file, entries) {
  const imports = ts.preProcessFile(code).importedFiles;
  for (const { fileName, pos, end } of imports.reverse()) {
    if (fileName !== FLOW && !fileName.startsWith(FLOW + '/')) continue;
    const subpath = '.' + fileName.slice(FLOW.length);
    const entry = flowExports[subpath];
    assert.match(entry, /^\.\/web\/src\/.+\.ts$/, `Unknown FLOW export ${subpath}`);
    entries.add(normalize(entry));
    const prefix = relative(dirname(file), '.').split(sep).join('/') || '.';
    const path = `${prefix}/standalone/${entry.slice(2)}`;
    code = code.slice(0, pos + 1) + path + code.slice(end + 1);
  }
  return code;
}

function embedFlow(out, entries) {
  for (const file of entries) {
    assert.match(file.split(sep).join('/'), /^web\/(src|generated)\/.+\.ts$/);
    const code = readFileSync(join(vendor, file), 'utf8');
    write(join(out, 'src/standalone', file), code);
    for (const { fileName } of ts.preProcessFile(code).importedFiles) {
      assert.match(fileName, /^\.\.?\//, `External dependency in FLOW module ${file}`);
      entries.add(join(dirname(file), fileName));
    }
  }
  const licenses = ['LICENSE'];
  if ([...entries].some(file => file.startsWith(join('web', 'generated') + sep))) licenses.push('THIRD_PARTY_NOTICES.md');
  const text = licenses.map(name => readFileSync(join(vendor, name), 'utf8'));
  write(join(out, notices), '# [FLOW](https://github.com/sandwichfarm/flow)\n\n' + text.join('\n'));
}

export function stageSources(id, out) {
  const pkg = manifest(id);
  const src = join(dir(id), 'src');
  const entries = new Set();
  for (const file of globSync('**/*.ts', { cwd: src, exclude: ['**/*.test.ts'] })) {
    const code = readFileSync(join(src, file), 'utf8');
    write(join(out, 'src', file), localImports(code, file, entries));
  }
  if (entries.size) {
    embedFlow(out, entries);
    delete pkg.dependencies[FLOW];
  }
  for (const range of Object.values({ ...pkg.dependencies, ...pkg.peerDependencies })) {
    assert.doesNotMatch(range, /^(link|file):/, `Local dependency in ${pkg.name}`);
  }
  return { pkg, extraFiles: entries.size ? [notices] : [] };
}
