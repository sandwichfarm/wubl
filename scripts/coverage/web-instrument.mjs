// V8 sees a TypeScript string literal. Istanbul observes the statements inside
// that literal, in the same strict QuickJS worker that runs the original.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import instrumentation from 'istanbul-lib-instrument';
import { FLOW_INSTRUMENT, readModuleDocument } from '@wubl/host/authoring';
import { runRestricted } from '../../tests/fixtures/restricted.mjs';
import { digest } from './source-identity.mjs';

const file = 'packages/host/src/flow-instrument.ts';

export function instrumentTemplate(text) {
  const { source } = readModuleDocument(FLOW_INSTRUMENT);
  assert.equal(text.split(FLOW_INSTRUMENT).length, 2, 'Expected one exact template literal');
  assert.equal(text.split(source).length, 2, 'Ambiguous script offsets');
  assert.doesNotMatch(source, /\b(?:istanbul|v8|c8)\s+ignore\b/);
  const prefix = text.slice(0, text.indexOf(source)).replace(/[^\r\n]/g, ' ');
  const input = prefix + source;
  const tool = instrumentation.createInstrumenter({
    coverageGlobalScope: '__probe', coverageGlobalScopeFunc: false,
    coverageVariable: 'files', produceSourceMap: true, autoWrap: false,
  });
  const code = tool.instrumentSync(input, file);
  assert.deepEqual(tool.lastSourceMap().sourcesContent, [input], 'Wrong embedded source');
  const hash = /var hash="([0-9a-f]{40})"/.exec(code)?.[1];
  assert(hash, 'Missing Istanbul record identity');
  // Keep the source counters intact. Only the diagnostic copy's last state
  // reply carries a record, in the slot normally reserved for opaque state.
  const device = 'device:null';
  assert.equal(code.split(device).length, 2, 'Expected one state reply');
  const trace = 'device:event.id==="trace"?JSON.stringify(__probe.files[' + JSON.stringify(file) + ']):null';
  const script = 'const __probe = {};\n' + code.replace(device, () => trace);
  const html = FLOW_INSTRUMENT.replace(source, () => script);
  assert.equal(readModuleDocument(html).source, script);
  return {
    html, hash, record: JSON.parse(JSON.stringify(tool.lastFileCoverage())),
    identity: { source: digest(source), document: digest(FLOW_INSTRUMENT), diagnostic: digest(html) },
  };
}

function assertCounts(actual, before) {
  assert.deepEqual(Object.keys(actual), Object.keys(before), 'Missing or unexpected counters');
  for (const [key, count] of Object.entries(actual)) {
    if (Array.isArray(before[key])) {
      assert(Array.isArray(count));
      assertCounts(count, before[key]);
    } else assert(Number.isSafeInteger(count) && count >= 0, 'Invalid counter');
  }
}

export function readCounters({ hash, record }, observed) {
  assert.equal(observed.hash, hash, 'Unexpected QuickJS coverage record');
  for (const key of ['path', 'statementMap', 'fnMap', 'branchMap']) {
    assert.deepEqual(observed[key], record[key], 'Changed QuickJS ' + key);
  }
  for (const key of ['s', 'f', 'b']) assertCounts(observed[key], record[key]);
  return { ...record, s: observed.s, f: observed.f, b: observed.b };
}

async function compare(root, template) {
  const [original, measured] = await runRestricted(root, [{ html: FLOW_INSTRUMENT }, { html: template.html }]);
  const record = JSON.parse(measured.final.state.device);
  measured.final.state.device = null;
  assert.deepEqual(measured, original, 'Instrumentation changed strict guest behavior');
  return { record, original };
}

function validate({ hello, initial, clamped, final, block }) {
  assert.equal(hello.name, 'SINE');
  for (const [message, id, level] of [[initial, 'initial', 0.3], [clamped, 'clamped', 1], [final, 'trace', 0.25]]) {
    assert.deepEqual(message, { type: 'state', id, state: { params: { level }, device: null } });
  }
  const { pcm } = block;
  assert.equal(block.t0, 0);
  assert.equal(block.frames, 128);
  assert.equal(pcm.length, 256);
  assert(pcm.every((value, i) => Number.isFinite(value) && value === pcm[i ^ 1]));
  assert(pcm.slice(0, 8).every(value => value === 0));
  assert(pcm.slice(8, 140).some(value => value !== 0));
  assert(pcm.slice(200).every(value => value === 0));
  return digest(Buffer.from(Float32Array.from(pcm).buffer));
}

export function verifyTemplate(root, identity) {
  const { identity: expected } = instrumentTemplate(readFileSync(join(root, file), 'utf8'));
  assert.deepEqual(identity, expected, 'Unexpected strict instrument bytes');
}

export async function instrumentCoverage(root) {
  const path = join(root, file);
  const template = instrumentTemplate(readFileSync(path, 'utf8'));
  const { record, original } = await compare(root, template);
  const pcm = validate(original);
  const map = createCoverageMap();
  map.addFileCoverage({ ...readCounters(template, record), path });
  return { map, instrument: { identity: template.identity, pcm } };
}
