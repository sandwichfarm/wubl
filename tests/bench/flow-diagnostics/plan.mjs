import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { diagnosticOrder } from '../standalone/order.mjs';

const arms = 'ABCDEFIWM';
// Lowercase tokens are extra cells within a matched order, never new products.
const observerControls = {
  a:['observed','A'], i:['observed','I'],
  p:['plain','A'], q:['plain','I'],
  x:['boundary','A'], y:['boundary','I'],
};
const pinned = { e:['pinned','E'], w:['pinned','W'] };

// Reject repeated permutations before any measurements. Each even round reverses
// the whole preceding order, including observer and same-binary fuel controls.
function block(options) {
  const { series, tokens, count, repeats = 2, extra = {} } = options;
  const key = count ? series + '-' + count : series;
  const orders = new Set();
  for (let n = 1; orders.size < repeats; n += 2) {
    assert.ok(n < 1000, 'Missing distinct diagnostic orders');
    orders.add(diagnosticOrder(tokens, key, n));
    orders.add(diagnosticOrder(tokens, key, n + 1));
  }
  return [...orders].flatMap((order,index) => [...order].map((token,k) => {
    const [kind, arm] = extra[token] ?? [series,token];
    const round = index + 1;
    return {
      series:kind, arm, round, count, id:[kind,round,arm,count].join('-'),
      distVariant:unmodified({ series:kind }) ? 'plain' : 'measured',
      block:key, position:k+1, predecessor:order[k-1] ?? null, token,
    };
  }));
}

export function schedule() {
  return [
    { id:'planner', series:'planner', round:1, arm:'AI', orders:['AI','IA','AI','IA','AI','IA'] },
    ...block({ series:'transport', tokens:'ABCDIp', count:1, repeats:6, extra:{ p:['packed','I'] } }),
    ...block({ series:'dsp', tokens:'ADI', count:1, repeats:6 }),
    ...[16,64].flatMap(count => block({ series:'restricted', tokens:'DEIWew', count, extra:pinned })),
    ...block({ series:'launch', tokens:arms, count:16 }),
    ...block({ series:'memory', tokens:arms+'aipqxy', count:64, extra:observerControls }),
  ];
}

export function profiling(spec) {
  return spec.block === 'memory-64';
}

export function unmodified(spec) {
  return spec.series === 'plain' || spec.series === 'boundary';
}

export function qualified(spec, rows) {
  if (spec.block !== 'restricted-64') return true;
  return [1,2].every(round => rows.some(r => r.series === spec.series && r.arm === spec.arm &&
    r.count === 16 && r.round === round && r.status === 'ok'));
}

export function distribution(values) {
  if (values.length === 0) return null;
  assert.ok(values.every(x => Number.isFinite(x) && x >= 0));
  const sorted = values.toSorted((a,b) => a-b);
  const at = p => sorted[Math.ceil(sorted.length * p / 100) - 1];
  return { count:values.length, p50:at(50), p95:at(95), p99:at(99), max:sorted.at(-1) };
}

export async function planner(builds, signal, run = promisify(execFile)) {
  const script = join(import.meta.dirname, '../sweep/planner.mjs');
  const { stdout } = await run(process.execPath, [script, builds.A.root, builds.I.root], {
    signal, timeout:120_000, env:{ ...process.env, TRIALS:'6' }, maxBuffer:256*1024,
  });
  const traces = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(traces.length, 3);
  assert.deepEqual(traces.map(t => [t.notes,t.regions,t.points]), [[16,1,0],[16,512,2048],[2048,1,0]]);
  for (const row of traces) {
    assert.equal(row.tracks, 64);
    assert.equal(row.blocks, 1000);
    assert.equal(row.wasmPlans, row.blocks, 'Missing planner execution proof');
    assert.match(row.sha, /^[a-f0-9]{64}$/);
    for (const key of ['baseline','feature']) {
      assert.equal(distribution(row[key])?.count, 6);
      assert.equal(distribution(row.setupMs[key])?.count, 6);
    }
  }
  return { traces, sampleRate:48000, blockFrames:512 };
}
