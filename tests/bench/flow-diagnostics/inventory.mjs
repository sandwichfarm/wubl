// Consume immutable production artifacts and already built guest examples.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build, version } from 'esbuild';
import { FLOW_INSTRUMENT } from '../../../apps/studio/src/agent/flow-instrument.ts';
import { artifacts } from '../sweep/artifacts.mjs';
import { pass, clip } from './kernels.mjs';
import { compiled, examples } from './build-guests.mjs';

import { sha } from '../standalone/manifest.mjs';
import { revisions } from '../standalone/plan.mjs';

const lock = '164d17670d3553834ed9547fba0ad5401e0fe92b0b9c29fac0c31f250f40a2d4';
const root = resolve(import.meta.dirname, '../../..');

export function asset(content) {
  return { sha256:sha(content), bytes:Buffer.byteLength(content), gzip:gzipSync(content, { level:9 }).length };
}

export function treeSizes(dist) {
  const files = [];
  function visit(base) {
    for (const entry of readdirSync(base, { withFileTypes:true })) {
      const file = join(base, entry.name);
      if (entry.isDirectory()) visit(file);
      else {
        assert.ok(entry.isFile(), 'Expected regular artifact');
        files.push({ name:relative(dist, file), ...asset(readFileSync(file)) });
      }
    }
  }
  visit(dist);
  return {
    bytes:files.reduce((sum, f) => sum + f.bytes, 0), gzip:files.reduce((sum, f) => sum + f.gzip, 0),
    files:files.sort((a,b) => a.name.localeCompare(b.name)),
  };
}

export function readBuild(input, arm) {
  const { dist, root, revision } = input;
  assert.ok(isAbsolute(dist) && (!root || isAbsolute(root)));
  assert.match(revision, /^[0-9a-f]{40}$/);
  if (revisions[arm]) assert.equal(revision, revisions[arm], 'Wrong historical build');
  const { buildHash } = artifacts(dist, null);
  assert.ok(buildHash, 'Missing Studio build ' + arm);
  return { dist, root:root ?? resolve(dist, '../../..'), revision, buildHash };
}

export function sampleFiles(task) {
  const html = task === 'gain'
    ? readFileSync(join(root, 'vendor/flow/examples/gain.html'), 'utf8') : FLOW_INSTRUMENT;
  const rust = readFileSync(join(examples, task + '.rs'), 'utf8');
  return { html, rust, wasm:readFileSync(join(compiled, task + '.wasm')) };
}

export function authoring(directory) {
  assert.ok(directory && isAbsolute(directory), 'Supply FLOW_TOKENIZER_ROOT');
  assert.equal(sha(readFileSync(join(directory, 'package-lock.json'))), lock, 'Wrong tokenizer lock');
  const req = createRequire(join(directory, 'package.json'));
  const tokenizer = req('./node_modules/gpt-tokenizer/package.json').version;
  assert.equal(tokenizer, '4.1.2');
  const { encode } = req('gpt-tokenizer/encoding/o200k_base');
  const cost = source => ({ ...asset(source), tokens:encode(source).length });
  const commands = name => execFileSync(name, ['--version'], { encoding:'utf8' }).trim();
  const tasks = ['gain','sine'].map(name => {
    const { html, rust, wasm } = sampleFiles(name);
    return {
      name, iframe:{ source:cost(html), buildCommands:0, generatedBytes:0, artifact:asset(html) },
      wasm:{ source:cost(rust), buildCommands:1, generatedBytes:wasm.length, artifact:asset(wasm) },
    };
  });
  return {
    tokenizer:'gpt-tokenizer@' + tokenizer, encoding:'o200k_base', lock,
    tasks, sharedCargoManifest:cost(readFileSync(join(examples,'Cargo.toml'),'utf8')),
    guestLock:asset(readFileSync(join(examples,'Cargo.lock'))),
    prerequisites:{ iframe:[], wasm:[commands('rustc'), commands('cargo'), 'wasm32-unknown-unknown'] },
    esbuild:version,
  };
}

export async function sdkFixture(root, arm, task) {
  const runtime = arm === 'D' ? 'flow' : 'runtime';
  const kernel = task === 'dsp' ? clip : pass;
  const contents = [
    "import { runDevice } from './packages/device/src/" + runtime + ".ts';",
    "runDevice({ name:'Probe', role:'effect', params:[], pages:[], encodings:['f32'],",
    '  create(){ return { render:' + kernel.toString() + ' }; } });',
  ].join('\n');
  const bundle = await build({
    stdin:{ contents, resolveDir:root }, write:false, bundle:true, platform:'browser',
    format:'iife', minify:false, legalComments:'none', logLevel:'silent', absWorkingDir:root,
  });
  const source = '<!doctype html><title>Probe</title><script>' + bundle.outputFiles[0].text + '</script>';
  return { source, artifact:asset(source), kernel:sha(kernel.toString()) };
}
