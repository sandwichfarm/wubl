import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { digest } from '../../scripts/coverage/source-identity.mjs';
import { legacyEntry, legacySample, verifyLegacyMap } from '../../scripts/coverage/web-legacy.mjs';

const html = '<script>open("🎧")</script>';
const archived = { id: 'example', html, hash: digest(html) };
const source = '(() => { install("🎚"); })();\n';
const prefix = '(()=>{const enter=Document.prototype.write.bind(document);\n';
const code = prefix + source + '\n;enter("\\u003cscript>open(\\"🎧\\")\\u003c/script>")})()';
const identity = legacyEntry(archived, source);
const end = prefix.length + source.length;

function script(count = 1) {
  const block = (startOffset, endOffset) => ({
    functionName: '', isBlockCoverage: true, ranges: [{ startOffset, endOffset, count }],
  });
  return {
    url: 'about:srcdoc', scriptId: '23', hash: digest(code),
    functions: [block(0, code.length), block(1, code.length - 3), block(prefix.length + 1, end - 5)],
  };
}

test('the historical wrapper binds exact document bytes, escape rules and adapter offsets', () => {
  assert.deepEqual(identity, {
    id: 'example', document: archived.hash, hash: digest(code),
    offset: prefix.length, length: source.length, total: code.length,
  });
  const result = legacySample(identity, [script(1), script(2)]);
  assert.deepEqual(result.functions.flatMap(fn => fn.ranges), [
    { startOffset: 0, endOffset: source.length, count: 3 },
    { startOffset: 1, endOffset: source.length - 5, count: 3 },
  ]);
  assert.throws(() => legacyEntry({ ...archived, html: html + ' ' }, source), /document hash/);
  assert.throws(() => legacyEntry(archived, source + '/*<\/SCRIPT>*/'), /Escaping/);
  assert.throws(() => legacySample(legacyEntry(archived, source + ' '), [script()]), /Missing exact/);
});

test('legacy coverage rejects wrong scripts, worker hits, activation and out-of-bounds blocks', () => {
  const wrong = [{ url: '' }, { url: 'about:blank' }, { hash: digest(source) }, { activation: true }, { realm: 'worker' }];
  assert.throws(() => legacySample(identity, wrong.map(fields => ({ ...script(), ...fields }))), /Missing exact/);
  assert.throws(() => legacySample(identity, [script(0)]), /never executed/);
  const missing = script();
  missing.functions.splice(1, 1);
  assert.throws(() => legacySample(identity, [missing]), /Expected one/);
  const coarse = script();
  for (const fn of coarse.functions) fn.isBlockCoverage = false;
  assert.throws(() => legacySample(identity, [coarse]), /No precise/);
  const escaped = script();
  escaped.functions.at(-1).ranges[0].endOffset = end + 1;
  assert.throws(() => legacySample(identity, [escaped]), /Range outside/);
});

test('legacy map provenance covers every adapter module and rejects stale or aliased sources', () => {
  const root = process.cwd();
  const names = ['guest', 'supervision-guard', 'binding', 'render'].map(name => 'packages/device/src/legacy-' + name + '.ts');
  const files = names.map(name => join(root, name));
  const options = { root, sources: new Set(files) };
  const path = join(root, 'legacy-guest.js');
  const sourcesContent = files.map(file => readFileSync(file, 'utf8'));
  const sourceMap = { version: 3, sources: names, sourcesContent, mappings: 'AAAA' };
  const check = changes => verifyLegacyMap(options, { path, sourceMap: { ...sourceMap, ...changes } });
  check({});
  assert.throws(() => check({ mappings: '' }), /Empty legacy/);
  assert.throws(() => check({ version: 2 }), /source map v3/);
  assert.throws(() => check({ sourceRoot: '..' }), /source root/);
  assert.throws(() => check({ sourcesContent: undefined }), /Missing legacy/);
  assert.throws(() => check({ sourcesContent: sourcesContent.with(2, 'changed') }), /Stale source map/);
  assert.throws(() => check({ sources: names.with(1, './' + names[0]) }), /Repeated legacy source/);
  assert.throws(() => check({ sources: names.with(0, 'foreign.ts') }), /Missing legacy source/);
  options.sources.delete(files[3]);
  assert.throws(() => check({}), /Missing legacy source/);
});
