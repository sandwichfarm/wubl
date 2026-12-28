// An opaque iframe creates the Worker from a blob. Only the exact reviewed
// program, in the intended realm, may supply device counters. The package
// owns the envelope and locates the entry in UTF-16 units, as used by V8.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { mergeScriptCovs } from '@bcoe/v8-coverage';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { build } from 'esbuild';
import ts from 'typescript';
import { digest } from './source-identity.mjs';
import { sourceCoverage, verifyEmbeddedMap } from './web-map.mjs';

export function checkProgram(source, { code, offset }) {
  assert(source && Number.isSafeInteger(offset) && offset > 0, 'Missing worker entry');
  assert.equal(code.slice(offset, offset + source.length), source, 'Wrong worker entry offset');
  assert.equal(code.indexOf(source), code.lastIndexOf(source), 'Ambiguous worker entry');
  return { hash: digest(code), offset, length: source.length, total: code.length };
}

async function artifact(root, pins) {
  const { processorOptions, processorProgram, reviewedEffect } = await import('@wubl/host/build');
  const effect = await reviewedEffect();
  const options = processorOptions(join(root, 'devices'));
  const { outputFiles } = await build({ ...options, sourcemap: 'external' });
  const script = outputFiles.find(file => file.path.endsWith('.js'));
  const sourceMap = JSON.parse(outputFiles.find(file => file.path.endsWith('.js.map')).text);
  const bytes = digest(script.contents);
  assert(script.text === effect.source, 'Regenerated processor differs from the reviewed build');
  assert.equal(effect.digest, bytes, 'Changed processor digest');
  assert.equal(effect.applicationPin, bytes, 'Wrong processor application pin');
  assert.equal(effect.documentPin, pins['fx-saturate'], 'Wrong processor document pin');
  const program = checkProgram(effect.source, await processorProgram(effect.source));
  const identity = { ...program, source: bytes, document: effect.documentPin };
  return { path: script.path, code: script.text, sourceMap, identity };
}

// The outer script always runs to install the guest. Its hit cannot establish
// invocation of the callback that owns the actual user program.
function callback(functions, from, to) {
  const entries = functions.filter(({ ranges: [range] }) =>
    range.startOffset > 0 && range.startOffset < from && range.endOffset >= to);
  assert.equal(entries.length, 1, 'Expected one worker callback owning the reviewed entry');
  return entries[0];
}

function relativeRange(range, from, to) {
  assert(range.startOffset >= from && range.endOffset <= to && range.endOffset > range.startOffset,
    'Range outside worker entry');
  return { ...range, startOffset: range.startOffset - from, endOffset: range.endOffset - from };
}

function observed(hash, samples) {
  return samples.filter(sample =>
    sample.realm === 'worker' && sample.url.startsWith('blob:null/') && sample.hash === hash);
}

function validateSample(script, total) {
  for (const fn of script.functions) {
    assert(fn.ranges.length, 'Empty worker profile');
    for (const { count, startOffset, endOffset } of fn.ranges) {
      assert(Number.isSafeInteger(count) && count >= 0, 'Invalid worker counter');
      assert(Number.isSafeInteger(startOffset) && Number.isSafeInteger(endOffset) &&
        startOffset >= 0 && startOffset < endOffset && endOffset <= total, 'Worker range outside verified program');
    }
  }
}

// A bootstrap that wins the race against Playwright's second debugger
// can register before precise profiling starts. Keep this activation proof
// out of every statement and branch total, including the enclosing callback.
function preciseCounters(script) {
  const functions = script.functions.map(fn => {
    if (!script.activation && fn.isBlockCoverage) return fn;
    const ranges = fn.ranges.map(range => ({ ...range, count: 0 }));
    return { ...fn, ranges };
  });
  return { ...script, functions };
}

export function workerSample(identity, samples) {
  const matching = observed(identity.hash, samples);
  assert(matching.length, 'No observed worker of the reviewed identity');
  return embeddedSample(identity, matching);
}

// Each caller authenticates its own program and realm. The reviewed entry
// can be embedded in a worker or in a historical iframe's installation code.
export function embeddedSample({ offset, length, total }, matching) {
  for (const sample of matching) validateSample(sample, total);
  const merged = mergeScriptCovs(structuredClone(matching).map(preciseCounters));
  const to = offset + length;
  const entry = callback(merged.functions, offset, to);
  const own = entry.ranges[0];
  const invoked = matching.some(script => script.functions.some(({ ranges: [range] }) =>
    range.startOffset === own.startOffset && range.endOffset === own.endOffset && range.count > 0));
  assert(invoked, 'Worker callback never executed');
  const [first, ...blocks] = entry.ranges;
  const body = { ...first, startOffset: 0, endOffset: length };
  const ranges = [body, ...blocks.map(range => relativeRange(range, offset, to))];
  const functions = [{ ...entry, functionName: '', ranges }];
  for (const fn of merged.functions) {
    const [range] = fn.ranges;
    if (range.startOffset < offset || range.startOffset >= to) continue;
    functions.push({ ...fn, ranges: fn.ranges.map(r => relativeRange(r, offset, to)) });
  }
  assert(functions.some(fn => fn.isBlockCoverage && fn.ranges[0].count > 0), 'No precise worker execution');
  return { ...merged, functions };
}

// Each of the four reviewed placements creates its own object URL. Script
// ids are local to the isolate. Never let a sibling provide activation or
// execution proof for another worker with the same program digest.
export function processorInstances(identity, samples) {
  const groups = Map.groupBy(observed(identity.hash, samples), sample => sample.url);
  assert.equal(groups.size, 4, 'Expected four independently observed reviewed workers');
  return Array.from(groups.values(), group => workerSample(identity, group));
}

// A hit during module setup or register() cannot prove an audio sample ran.
// Locate the reviewed effect's sample loop in its original TypeScript so line
// moves do not silently change which part of the processor we require.
export function sampleLoop(source) {
  const file = ts.createSourceFile('device.ts', source, ts.ScriptTarget.Latest);
  const loops = [];
  function visit(node) {
    if (ts.isMethodDeclaration(node) && node.name.getText(file) === 'render') {
      for (const child of node.body?.statements ?? []) {
        if (ts.isForStatement(child) && ts.isBlock(child.statement)) loops.push(child.statement);
      }
    } else ts.forEachChild(node, visit);
  }
  visit(file);
  assert.equal(loops.length, 1, 'Expected one reviewed render loop');
  const first = file.getLineAndCharacterOfPosition(loops[0].getStart(file)).line + 2;
  const last = file.getLineAndCharacterOfPosition(loops[0].getEnd()).line;
  assert(first <= last, 'Cannot distinguish the sample loop body from its header');
  return [first, last];
}

async function processorCoverage({ root, sources, pins, out }, samples, retain) {
  const { path, code, sourceMap, identity } = await artifact(root, pins);
  verifyEmbeddedMap({ root, sources }, { path, sourceMap });
  const trace = observed(identity.hash, samples);
  if (retain) writeFileSync(join(out, 'processor-v8.json.gz'), gzipSync(JSON.stringify(trace)));
  else assert.equal(trace.length, samples.length, 'Unexpected program in processor trace');
  const device = join(root, 'devices/fx-saturate/src/device.ts');
  const workers = processorInstances(identity, trace);
  const [first, last] = sampleLoop(readFileSync(device, 'utf8'));
  const dspLines = [];
  for (const worker of workers) {
    const one = await sourceCoverage(path, [worker], structuredClone(sourceMap), code);
    const lines = createCoverageMap(one).fileCoverageFor(device).getLineCoverage();
    const measured = Object.entries(lines).filter(([n, count]) => Number(n) >= first && Number(n) <= last && count > 0).length;
    assert(measured > 0, 'No measured device worker DSP');
    dspLines.push(measured);
  }
  const locations = await sourceCoverage(path, workers, sourceMap, code);
  const map = createCoverageMap();
  for (const [file, data] of Object.entries(locations)) if (sources.has(file)) map.addFileCoverage(data);
  const counters = map.files().sort().map(file => {
    const { s, f, b } = map.fileCoverageFor(file);
    return [relative(root, file), s, f, b];
  });
  return { map, identity: { ...identity, first, last, dspLines, counters: digest(JSON.stringify(counters)) } };
}

export function collectProcessor(options, samples) {
  return processorCoverage(options, samples, true);
}

export async function verifyProcessor(options, expected) {
  const trace = gunzipSync(readFileSync(join(options.out, 'processor-v8.json.gz')));
  const { identity } = await processorCoverage(options, JSON.parse(trace), false);
  assert.deepEqual(expected, identity, 'Different worker release at publication');
}
