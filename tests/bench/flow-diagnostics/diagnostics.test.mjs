import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sha } from '../standalone/manifest.mjs';
import { evidence, pairedCosts } from './compare.mjs';
import { asset, treeSizes } from './inventory.mjs';
import { clip, pass } from './kernels.mjs';
import { distribution, schedule } from './plan.mjs';
import { run, source, verifyPCM } from './probe.mjs';
import { usage } from './processes.mjs';
import { allocation } from './profile.mjs';
import { record } from './run.mjs';
import { accumulator } from './trace.mjs';

test('approved finite schedule balances the six permutations and reverses the profile runs', () => {
  const total = schedule();
  const order = series => total.filter(row => row.series === series).map(row => row.arm).join('');
  assert.equal(total.length, 51);
  assert.equal(order('planner'), 'AD');
  const orders = order('transport').match(/.../g);
  assert.equal(new Set(orders).size, 6);
  assert.ok(orders.every(s => [...s].sort().join('') === 'ACD'));
  assert.equal(order('dsp'), 'DDDDDD');
  assert.equal(order('restricted'), 'DEED');
  assert.equal(order('launch'), 'ABCDEFFEDCBA');
  assert.equal(order('memory'), 'ACDEFFEDCA');
  assert.deepEqual(distribution([4, 3, 5, 1, 2]), { count:5, p50:3, p95:5, p99:5, max:5 });
  assert.equal(distribution([]), null);
  assert.throws(() => distribution([5, NaN]));
});

test('the PCM oracle detects a changed sample, wrong block or broken gain', () => {
  const input = source(3), out = new Float32Array(input.length);
  for (const [task, kernel] of [['transport',pass],['dsp',clip]]) {
    kernel(out, 0, 512, { input });
    verifyPCM(out, task, 3);
    assert.throws(() => verifyPCM(out, task, 4));
    out[777] = NaN;
    assert.throws(() => verifyPCM(out, task, 3));
  }
  verifyPCM(input.map(x => x*0.5), 'restricted', 3);
  assert.throws(() => verifyPCM(input, 'restricted', 3));
});

test('a replaced process invalidates the interval even if it exited before the last snapshot', () => {
  const snap = (atMs,id,cpu) => ({ atMs, issues:[], rows:[{ id, cpu, role:'browser' }] });
  const a = snap(100, 'p1', 4), b = snap(1100, 'p1', 4.25);
  assert.equal(usage([a,b]).pct, 25);
  assert.equal(usage([a,snap(500,'p2',4),b]).pct, null);
  assert.equal(usage([a,{ ...b, issues:['unavailable'] }]).pct, null);
  assert.equal(usage([a,a]), null);
});

test('the transient trace preserves GC and overlapping allocator counters with private fields removed', () => {
  const reader = accumulator(new Map([[55,{ id:'p1' }]]));
  const consume = event => reader.consume({ pid:55, tid:22, ...event });
  const bytes = node => ({ attrs:{ size:{ units:'bytes', value:node } } });
  consume({ args:{ dumps:{ allocators:{
    gpu:bytes('10'), 'gpu/angle/metal':bytes('0x30'), 'gpu/private-address':bytes('123'),
    'skia/gpu':bytes('invalid'), '/private/url':bytes('9'),
  } } } });
  consume({ pid:99, name:'MinorGC', ph:'X', dur:40 });
  consume({ name:'MinorGC', ph:'X', dur:250, args:{ usedHeapSizeBefore:90, usedHeapSizeAfter:50 } });
  consume({ name:'MajorGC', ph:'B', ts:0, args:{ usedHeapSizeBefore:100 } });
  consume({ name:'MajorGC', ph:'E', ts:3000, args:{ usedHeapSizeAfter:10 } });
  const result = reader.result();
  assert.deepEqual(result.counters, { p1:{ gpu:{ size:16 }, 'gpu/angle/metal':{ size:48 } } });
  assert.equal(result.gcDurationMs.max, 3);
  assert.deepEqual(result.observedGC.map(g => g.after), [50,10]);
  assert.equal(result.unmatched, 0);
  assert.equal(accumulator(new Map()).result().observedGC, null);
});

test('allocation summaries discard stacks and report missing data as unknown', () => {
  const head = { selfSize:2, children:[{ selfSize:11, callFrame:'private' }] };
  assert.deepEqual(allocation({ head, samples:[{}] }), { interval:65536, bytes:13, nodes:2, samples:1 });
  assert.equal(allocation(null), null);
  assert.equal(allocation({ head:{ selfSize:-1 } }), null);
});

test('paired costs flag every increase and reject unequal evidence', () => {
  const base = { series:'transport', round:1, version:'1', proof:'same', id:'A', costs:{ x:1, y:4 } };
  const views = [base,{ ...base, id:'C', proof:'bad' },{ ...base, id:'D', costs:{ x:1.01, y:2 } }];
  const pairs = pairedCosts(views);
  assert.equal(pairs.length, 3);
  assert.deepEqual(pairs[1].increased, ['x']);
  assert.equal(pairs[1].delta.y, -2);
  assert.equal(pairs[2].comparable, false);
  assert.equal(pairs[2].delta.x, null);
  assert.deepEqual(evidence({ status:'interrupted' }), []);
});

test('each raw checkpoint hashes the exact append-only records and retains failures', t => {
  const dir = mkdtempSync(join(tmpdir(), 'flow-record-'));
  t.after(() => rmSync(dir, { recursive:true }));
  writeFileSync(join(dir,'fixture.wasm'), 'fixture');
  const inventory = treeSizes(dir);
  assert.equal(inventory.gzip, asset('fixture').gzip);
  assert.equal(inventory.files.length, 1);
  const summary = { rows:[], costs:[], complete:false };
  const write = record(dir, summary);
  const row = { series:'memory', arm:'E', round:1, status:'unavailable' };
  write(row);
  write({ ...row, round:2, status:'interrupted' });
  assert.equal(summary.raw.sha256, sha(readFileSync(join(dir,'raw.jsonl'))));
  assert.equal(summary.rows.length, 2);
  assert.equal(JSON.parse(readFileSync(join(dir,'summary.json'))).complete, false);
});

test('a guest disconnecting during hello fails the probe and closes the handle', async t => {
  let closed = 0;
  const handle = {
    hash:'abc', onClosed(cb) { cb('guest disconnected'); }, onMessage() {},
    close() { closed++; },
  };
  const host = { mount:async () => handle };
  globalThis.window = { __wubl:{ studio:{ host } } };
  t.after(() => { delete globalThis.window; });
  await assert.rejects(run({ count:1, fixture:{ options:{ hash:'abc' } } }), /guest disconnected/);
  assert.equal(closed, 1);
});

test('GPU accounting requires one stable process through the dump and separates IOAccelerator counters', () => {
  const processes = { rows:[{ id:'p1', role:'GPU', physical:100 }], issues:[], rss:10, physical:100 };
  const labels = { ioaccelerator:{ nonpurgeable_size:15, resident_size:11 }, iosurface:{ nonpurgeable_size:21 } };
  const row = {
    series:'memory', status:'ok', graph:{ semanticLayoutHash:'same' }, result:{},
    records:[{ processes }], afterDump:processes,
    trace:{ complete:true, memoryDump:true, counters:{ p1:labels } },
  };
  const [steady] = evidence(row);
  assert.equal(steady.costs.gpuProcessFootprint, 100);
  assert.equal(steady.costs.ioAcceleratorNonpurgeable, 15);
  assert.equal(steady.costs.ioAcceleratorResident, 11);
  assert.equal(steady.costs.ioSurfaceNonpurgeable, 21);
  assert.equal(steady.costs.ioAcceleratorVirtual, null);
  const [churn] = evidence({ ...row, afterDump:{ rows:[] } });
  assert.equal(churn.costs.gpuProcessFootprint, undefined);
});
