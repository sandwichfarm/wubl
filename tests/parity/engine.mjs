import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { editRows, launchRows } from './edit-playback.mjs';
import { loadEngine } from './load-engine.mjs';
import { captureRows, graphRows, sampleRows, sidechainRows, stripRows, wireRows } from './pcm.mjs';
import { revision, verifyReference } from './reference.mjs';
import { documentRows, projectRows } from './song.mjs';
import { clockRows, playbackRows } from './transport.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const golden = new URL('./7023da4.json', import.meta.url);

function* traces(e) {
  yield ['project', projectRows(e)];
  yield ['document', documentRows(e)];
  yield ['protocol', wireRows(e)];
  yield ['capture', captureRows(e)];
  yield ['sidechains', sidechainRows(e)];
  yield ['graph', graphRows(e)];
  yield ['launch', launchRows(e)];
  for (const seed of [499, 7_023]) yield ['edits-' + seed, editRows(e, seed)];
  for (const [rate, frames] of [[44_100, 256], [48_000, 512], [96_000, 1_024]]) {
    yield ['clock-' + rate, clockRows(e, rate)];
    yield ['samples-' + rate, sampleRows(e, rate)];
    yield ['strip-' + rate, stripRows(e, rate)];
    for (const session of [false, true]) {
      const label = (session ? 'session-' : 'timeline-') + rate + '-' + frames;
      yield [label, playbackRows(e, { rate, frames, session })];
    }
  }
}

// Keep object and Map insertion order, distinguish missing properties from
// explicit undefined and compare the actual bytes of each typed array view.
function encode(_key, value) {
  if (value === undefined) return { type: 'undefined' };
  if (typeof value === 'number' && !Number.isFinite(value)) return { number: String(value) };
  if (Object.is(value, -0)) return { number: '-0' };
  if (value instanceof Map) return { entries: [...value] };
  if (value instanceof Set) return { members: [...value] };
  if (ArrayBuffer.isView(value)) {
    const sha256 = createHash('sha256').update(value).digest('hex');
    return { type: value.constructor.name, bytes: value.byteLength, sha256 };
  }
  return value;
}

function difference(label, index, expected, actual) {
  if (expected === undefined) return label + ' has an extra row ' + index;
  let i = 0;
  while (expected[i] === actual[i]) i++;
  const excerpt = s => s.slice(Math.max(0, i - 70), i + 90);
  return [label + ' row ' + index, '  baseline ' + excerpt(expected), '  current  ' + excerpt(actual)].join('\n');
}

function digest(rows, inspect) {
  const hash = createHash('sha256');
  let count = 0;
  let notes = 0;
  let params = 0;
  for (const row of rows) {
    const line = JSON.stringify(row, encode);
    inspect?.(line, count);
    hash.update(line).update('\n');
    count++;
    if (row.plan?.notes) {
      for (const track of row.plan.notes) notes += track.length;
      for (const events of row.plan.params.values()) params += events.length;
    }
  }
  assert.ok(count > 0);
  return { rows: count, ...(notes ? { notes, params } : {}), sha256: hash.digest('hex') };
}

function reference(engine, lines) {
  const cases = {};
  for (const [label, rows] of traces(engine)) {
    const serialized = [];
    cases[label] = digest(rows, lines ? line => serialized.push(line) : undefined);
    lines?.set(label, serialized);
  }
  return { revision, cases };
}

function compare(engine, expected, lines) {
  const mismatches = [];
  let plans = 0;
  let total = 0;
  const labels = [];
  for (const [label, rows] of traces(engine)) {
    labels.push(label);
    const baseline = lines?.get(label);
    let first;
    const result = digest(rows, (line, i) => {
      if (baseline && !first && baseline[i] !== line) first = difference(label, i, baseline[i], line);
    });
    const wanted = expected.cases[label];
    if (result.sha256 !== wanted.sha256 || result.rows !== wanted.rows || result.notes !== wanted.notes || result.params !== wanted.params) {
      mismatches.push(first ?? (label + ' expected ' + JSON.stringify(wanted) + ' got ' + JSON.stringify(result)));
    }
    if (wanted.notes) plans += result.rows;
    total += result.rows;
  }
  assert.deepEqual(labels, Object.keys(expected.cases));
  if (mismatches.length) throw Error(mismatches.join('\n'));
  return { traces: labels.length, total, plans };
}

function extraEdits(before, after, seeds) {
  let total = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const expected = editRows(before, seed);
    for (const row of editRows(after, seed)) {
      const current = expected.next();
      assert.equal(current.done, false, 'Unexpected block for seed ' + seed);
      assert.deepEqual(row, current.value, 'Seed ' + seed + ', frame ' + row.plan.t0);
      total++;
    }
    assert.ok(expected.next().done, 'Missing block for seed ' + seed);
  }
  return total;
}

async function main(args) {
  const record = args[0] === '--record';
  const path = args[record ? 1 : 0];
  if (record ? args.length !== 2 : args.length > 1) throw Error('Usage: node tests/parity/engine.mjs [--record] [BASELINE_WORKTREE]');
  const seeds = Number(process.env.PARITY_SEEDS ?? 0);
  assert.ok(Number.isSafeInteger(seeds) && seeds >= 0, 'PARITY_SEEDS must be a nonnegative integer');
  if (seeds && (!path || record)) throw Error('PARITY_SEEDS requires a live comparison with the frozen checkout');
  if (path) verifyReference(path);
  const baseline = path ? await loadEngine(path, { pcm: true }) : undefined;
  if (record) {
    console.log(JSON.stringify(reference(baseline), null, 2));
    return;
  }
  const expected = JSON.parse(readFileSync(golden, 'utf8'));
  assert.equal(expected.revision, revision);
  const lines = path ? new Map() : undefined;
  if (path) assert.deepEqual(reference(baseline, lines), expected, 'Baseline disagrees with the committed reference');
  // Keep the release entry point unmodified for the first pass. Require the
  // same bytes and a positive invocation count in a separately bundled pass.
  const release = await loadEngine(root, { pcm: true });
  const totals = compare(release, expected, lines);
  const engine = await loadEngine(root, { observe: true, pcm: true });
  assert.deepEqual(compare(engine, expected, lines), totals);
  const calls = engine.wasmCalls;
  assert.equal(calls.get('planner_next'), totals.plans, 'Expected one Wasm plan per playback block');
  const exports = [
    'frame_at', 'capture_take', 'subscriptions_settle', 'busgraph_done', 'header_error',
    'normalize_context', 'stretch', 'wavencoder_write_chunk', 'signalblock_mix', 'signalblock_strip',
  ];
  for (const name of exports) {
    assert.ok(calls.get(name) > 0, 'Unobserved Wasm export ' + name);
  }
  const extraPlans = extraEdits(baseline, engine, seeds);
  assert.equal(calls.get('planner_next'), totals.plans + extraPlans);
  console.log(JSON.stringify({ revision, ...totals, extraPlans, wasmPlans: calls.get('planner_next') }));
}

await main(process.argv.slice(2));
