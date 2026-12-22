// See docs/performance/rust-community.md for the two checkouts and build commands.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { selectOptimalRelays } from 'applesauce-core/helpers';

const [, , baseline, candidate] = process.argv;
assert.ok(baseline, 'Pass a prepared baseline checkout and optionally a prepared candidate checkout');
const before = realpathSync(baseline);
const after = realpathSync(candidate ?? fileURLToPath(new URL('../../../', import.meta.url)));
assert.notEqual(before, after, 'Choose two different checkouts');

// The historical benchmark prints a Node table. Read the same fields on each
// side without changing its instrumentation or timing the process startup.
function catalogue(cwd) {
  const result = execFileSync(process.execPath, ['packages/nostr/test/benchmark.mjs', '--relay'], {
    cwd, encoding: 'utf8', timeout: 65_000, env: { ...process.env, FORCE_COLOR: '0' },
  });
  const values = {};
  for (const line of result.split('\n')) {
    if (!line.startsWith('│')) continue;
    const [label, ...cells] = line.split('│').slice(1, -1).map(s => s.trim());
    if (!['native', 'sql.js in Node', 'memory', 'discover'].includes(label)) continue;
    const names = label === 'discover' ? ['first', 'all']
      : ['coldFirst', 'coldAll', 'warmFirst', 'warmAll', 'warmQuery', 'warmLookupMedian'];
    for (const [i, name] of names.entries()) {
      if (label === 'memory' && name.startsWith('cold')) continue;
      const time = Number(cells[i]);
      assert.ok(Number.isFinite(time), 'Invalid benchmark result for ' + label + ' ' + name);
      values[label + ' ' + name] = time;
    }
  }
  assert.equal(Object.keys(values).length, 18, 'Incomplete catalogue or loopback table');
  return values;
}

function stats(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const n = sorted.length;
  const median = (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2;
  return { median: +median.toFixed(3), min: sorted[0], max: sorted[n - 1] };
}

function summarize(pairs) {
  const a = stats(pairs.map(([value]) => value));
  const b = stats(pairs.map(([, value]) => value));
  const faster = pairs.filter(([old, current]) => current < old).length;
  const changePercent = +(100 * (b.median / a.median - 1)).toFixed(1);
  return { baseline: a, candidate: b, changePercent, faster, pairs };
}

function cataloguePairs() {
  const samples = [];
  for (let group = 0; group < 4; group++) {
    // Alternate ABBA and BAAB. Store each pair in baseline, candidate order.
    const ab = () => [catalogue(before), catalogue(after)];
    const ba = () => [catalogue(after), catalogue(before)].reverse();
    samples.push(...(group % 2 ? [ba(), ab()] : [ab(), ba()]));
  }
  return Object.fromEntries(Object.keys(samples[0][0]).map(key =>
    [key, summarize(samples.map(([a, b]) => [a[key], b[key]]))]));
}

function isolated(calls, original, port) {
  assert.deepEqual(original(), port());
  const measure = run => {
    const start = performance.now();
    for (let i = 0; i < calls; i++) run();
    return (performance.now() - start) * 1000 / calls;
  };
  measure(original);
  measure(port);
  const pairs = Array.from({ length: 16 }, (_, i) =>
    i % 2 ? [measure(port), measure(original)].reverse() : [measure(original), measure(port)]);
  return { calls, ...summarize(pairs) };
}

async function operationPairs() {
  const load = (root, file) => import(pathToFileURL(join(root, 'packages/nostr/src', file)).href);
  const { copyUnsigned: original } = await load(before, 'wire.ts');
  const { copyUnsigned: port } = await load(after, 'wire.ts');
  const { selectRelays } = await load(after, 'outbox.ts');
  const author = n => n.toString(16).padStart(64, '0');
  const event = {
    pubkey: author(1), kind: 33575, created_at: 1700000000, content: 'Instrument 🎵 '.repeat(64),
    tags: Array.from({ length: 18 }, (_, i) => ['a', '33570:' + author(i) + ':synth', 'wss://relay.example']),
  };
  const users = Array.from({ length: 1000 }, (_, i) => ({
    pubkey: author(i), relays: Array.from({ length: 7 }, (_, j) => 'wss://' + ((i * 37 + j * 11) % 417) + '.example/'),
  }));
  const planner = (rows, maxConnections, calls) => isolated(calls,
    () => selectOptimalRelays(rows, { maxConnections, maxRelaysPerUser: 4 }),
    () => selectRelays(rows, maxConnections, 4));
  return {
    admission: isolated(1000, () => original(event), () => port(event)),
    medium: planner(users.slice(0, 20), 10, 120),
    large: planner(users, 20, 5),
  };
}

const catalogueMs = cataloguePairs();
const operationUs = await operationPairs();
console.log(JSON.stringify({ node: process.version, catalogueMs, operationUs }, null, 2));
