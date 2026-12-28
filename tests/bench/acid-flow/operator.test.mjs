import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { acidPcmSha256, bassline, config, counts, events, schedule } from './fixture.mjs';
import { collect, journal, options } from './journal.mjs';
import { cleanLive, summarize } from './report.mjs';
import { timings, verifyParity } from './workbench.mjs';
import { acidSchedule } from '../standalone/order.mjs';
import { revisions } from '../standalone/plan.mjs';
import { syntheticAcid } from './test-inputs.mjs';

const metadata = {
  buildHash: 'b'.repeat(64),
  artifacts: { acid: { sha256: 'd'.repeat(64) }, 'acid-wasm': { sha256: 'e'.repeat(64) } },
};

function synthetic(row) {
  const scale = row.arm === 'D' ? 2 : 1;
  const pin = { protocol: 'flow', projection: row.projection, hash: metadata.artifacts[row.kind].sha256 };
  const placements = Array.from({ length: row.count }, (_, i) => ({
    id: 'guest-' + i, kind: 'acid', pin, mounted: pin, encoding: 'f32', artifactHash: pin.hash,
  }));
  return {
    ...row, buildHash: metadata.buildHash, status: 'ok', placements, layoutHash: pin.hash,
    semanticLayoutHash: '5'.repeat(64), pcmSha256: '0'.repeat(64), outputRate: 48000, outputChannels: 2,
    ...timings({ readyMs: 3 * scale, rounds: Array(375).fill(scale * (row.pair + 1)) }),
    exportMs: scale * 500, exportPeak: 0.1, liveMs: 4000, liveFrames: 192000, liveXruns: 0,
    peaks: Array(row.count).fill(0.1), blocks: Array(row.count).fill(375), minBlocks: 375,
    masked: false, healthEvents: 0, leadFrames: 2432,
    routing: { lostBlocks: 0, skippedBlocks: 0, sinkErrors: 0, sinkWorkerFailures: 0 },
  };
}

test('retains the sample times, message order, clip notes and locks from b77c1c45', () => {
  const lines = Array.from({ length: 32 }, (_, i) => bassline(i));
  const hash = createHash('sha256').update(JSON.stringify({ events, lines })).digest('hex');
  assert.equal(hash, '4480cc8f5d3905b4aedebe6375061a6f9a311bf7d11e19dea5bb21c04a6997fa');
  assert.deepEqual(config, { sampleRate: 48000, block: 512, blocks: 375, warm: 64, horizonMs: 40, liveSeconds: 4 });
});

test('six rotations give three adjacent pairs in each order at every count', () => {
  const plan = schedule();
  assert.equal(plan.length, 60);
  assert.deepEqual(plan.filter((_, i) => i % 10 === 0).map(r => r.count), [1, 4, 8, 16, 32, 1]);
  for (const count of counts) {
    const orders = Array.from({ length: 6 }, (_, pair) =>
      plan.filter(r => r.count === count && r.pair === pair).map(r => r.arm).join(''));
    assert.equal(orders.filter(order => order === 'DE').length, 3);
    assert.equal(orders.filter(order => order === 'ED').length, 3);
  }
  for (let i = 0; i < plan.length; i += 2) {
    assert.equal(plan[i].count, plan[i + 1].count);
    assert.equal(plan[i].pair, plan[i + 1].pair);
  }
});

test('nearest rank and deadline counts use the original unrounded measurements', () => {
  const rounds = Array.from({ length: 375 }, (_, i) => i + 1).reverse();
  const t = timings({ readyMs: 5, rounds });
  assert.deepEqual([t.roundMs, t.p50, t.p95, t.p99, t.max, t.overBudget], [188, 188, 357, 372, 375, 365]);
  const blockMs = 1000 * 512 / 48000;
  assert.equal(timings({ readyMs: 1, rounds: Array(375).fill(blockMs) }).overBudget, 0);
  assert.throws(() => timings({ readyMs: 1, rounds: Array(375).fill(NaN) }));
  assert.throws(() => timings({ readyMs: 1, rounds: [] }));
});

test('the live window requires a full four seconds of guest completions and the declared lead', () => {
  const row = synthetic(schedule()[0]);
  assert.equal(cleanLive(row),true);
  for (const change of [{minBlocks:374},{leadFrames:0},{leadFrames:2433},{masked:true},
    {healthEvents:1},{routing:{...row.routing,lostBlocks:1}}]) {
    assert.equal(cleanLive({...row,...change}),false);
  }
});

test('never silently relaxes preflight tolerances or accepts a partial score', () => {
  const parity = { peak: 0.3, maxError: 0, samples: 384000, different: 0, pcmSha256: acidPcmSha256 };
  verifyParity(parity);
  for (const mutation of [{ peak: 0 }, { peak:Infinity }, { samples: 0 }, { maxError: 1.01e-6 }, { maxError:1e-7 },
    { maxError:null }, { maxError:-1 }, { different: 1 }, { pcmSha256: null }]) {
    assert.throws(() => verifyParity({ ...parity, ...mutation }));
  }
});

test('summarizes each pair directly, retaining misses and unclean live windows', () => {
  const rows = schedule().map(synthetic);
  const report = summarize(rows, metadata);
  assert.equal(report.complete, true);
  assert.equal(report.cleanLive, true);
  assert.equal(report.results.length, 10);
  assert.equal(report.webTimeOverWasmTime.length, 5);
  for (const row of report.webTimeOverWasmTime) {
    assert.deepEqual(row.round, { min: 2, median: 2, max: 2, aboveOne: 6 });
  }
  assert.equal(report.results[0].overBudget, 375);
  rows[0].liveXruns = 2;
  rows[1].masked = true;
  rows[2].leadFrames++;
  rows[3].routing.lostBlocks = 1;
  const degraded = summarize(rows, metadata);
  assert.equal(degraded.cleanLive, false);
  assert.equal(degraded.results[0].xruns, 2);
  assert.deepEqual(degraded.results.slice(0, 4).map(r => r.cleanLiveTrials), [5, 5, 5, 5]);
});

test('rejects fallback, repeated rows, corrupt identity proofs and divergent exports', () => {
  const rows = schedule().map(synthetic);
  const fail = x => assert.throws(() => summarize(x, metadata));
  fail(rows.slice(1));
  fail([rows[1], ...rows.slice(1)]);
  for (const mutation of [{ status: 'error' }, { buildHash: 'a'.repeat(64) }, { placements: [] },
    { pcmSha256: '1'.repeat(64) }, { semanticLayoutHash: '2'.repeat(64) }, { layoutHash: '3'.repeat(64) },
    { exportMs: 0 }, { peaks: [0] }, { liveFrames: 191999 }, { outputChannels: 1 }, { outputRate: 44100 },
    { p99: 1e9 }, { liveXruns: -1 }, { minBlocks: 374 }, { overBudget: 10 }]) {
    fail([{ ...rows[0], ...mutation }, ...rows.slice(1)]);
  }
  rows[0].placements[0].mounted = null;
  fail(rows);
});

test('the earlier of operator deadline and 35 minutes wins, and output cannot overwrite assets', t => {
  const dir = mkdtempSync(join(tmpdir(), 'acid-test-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const env = {
    OUT: join(dir, 'raw.jsonl'), TEST_RUN_DIR: dir, CHANNEL: 'chromium',
    FLOW_ACID_PLAN:join(dir, 'acid-plan.json'), FLOW_CONFIG:join(dir, 'builds.json'),
    FLOW_DEADLINE_UNIX_MS: '10000000', FLOW_MATRIX: '1', WUBL_BENCH_HARDWARE: '0',
    WUBL_TEST_CLOCK: '1', WUBL_TEST_HIDDEN: '1',
  };
  const builds = {};
  for (const id of ['A','D','I']) {
    const root = join(dir, id), dist = join(root, 'studio');
    builds[id] = { root, dist, revision:revisions[id] ?? 'd'.repeat(40) };
    env['DIST_' + id] = dist;
    env['ROOT_' + id] = root;
  }
  writeFileSync(env.FLOW_CONFIG, JSON.stringify({ builds }));
  writeFileSync(env.FLOW_ACID_PLAN, JSON.stringify(acidSchedule()));
  assert.equal(options(env, 1000).deadline, 2101000);
  assert.equal(options({ ...env, FLOW_DEADLINE_UNIX_MS: '1500' }, 1000).deadline, 1500);
  for (const mutation of [{ FLOW_DEADLINE_UNIX_MS: '1000' }, { OUT: join(env.DIST_A, 'raw') },
    { ROOT_I:env.ROOT_D }, { DIST_D:env.DIST_A }, { FLOW_CONFIG:null },
    { WUBL_BENCH_HARDWARE: '1' }, { FLOW_MATRIX: '' }, { CHANNEL: 'other' }]) {
    assert.throws(() => options({ ...env, ...mutation }, 1000));
  }
  writeFileSync(env.FLOW_ACID_PLAN, JSON.stringify(acidSchedule().reverse()));
  assert.throws(() => options(env, 1000), /frozen order/);
});

function simulatedPower() {
  let totalMs = 0;
  return () => ({ power: 'ac', cpu: { totalMs: ++totalMs, busyMs: totalMs / 2 }, load: [0] });
}

test('journals raw rows before publication, including interruptions, without clobbering evidence', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'acid-journal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'raw.jsonl'), log = journal(out);
  const signal = new AbortController().signal;
  const rows = await collect({ metadata, log, signal, sample: simulatedPower(), run: row => Object.assign(row, synthetic(row)) });
  log.metadata(metadata);
  log.summary(summarize(rows, metadata));
  assert.equal(rows[0].busyPct, 50);
  assert.equal(readFileSync(out, 'utf8').trimEnd().split('\n').length, 60);
  assert.equal(JSON.parse(readFileSync(out + '.summary.json')).complete, true);
  assert.throws(() => journal(out));
  assert.throws(() => log.append('a'.repeat(1024 * 1024)));
});

test('a stopped operator keeps the interrupted row and cannot start another one', async t => {
  t.mock.method(console, 'error', () => undefined);
  const controller = new AbortController(), rows = [];
  const run = row => { row.stage = 'live'; controller.abort(); };
  await assert.rejects(collect({ metadata, log: { append: row => rows.push(row) }, signal: controller.signal,
    sample: simulatedPower(), run }), { name: 'AbortError' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'interrupted');
  assert.equal(rows[0].stage, 'live');
});

test('switching to battery keeps the partial result and stops before another profile launches', async () => {
  const samples = simulatedPower(), rows = [];
  let power = 'ac';
  const sample = () => ({ ...samples(), power });
  const run = () => { power = 'battery'; };
  await assert.rejects(collect({ metadata, sample, run, signal: new AbortController().signal,
    log: { append: row => rows.push(row) } }), /Power changed/);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'interrupted');
  assert.equal(rows[0].after.power, 'battery');
});

test('all 150 fresh launches must retain the right build, work, PCM, order and two drains', async () => {
  const builds = Object.fromEntries(['A','D','I'].map(id =>
    [id, { revision:revisions[id], browser:{ buildHash:createHash('sha256').update(id).digest('hex') } }]));
  const { metadata, rows } = syntheticAcid(builds);
  const report = summarize(rows, metadata);
  assert.equal(report.trials, 150);
  assert.equal(report.results.length, 25);
  assert.equal(report.comparisons.length, 35);
  for (const cell of report.comparisons.filter(r => r.pair === 'AI')) {
    for (const phase of ['round','firstExport','export']) {
      assert.equal(cell[phase].medianPct, 100);
      assert.equal(cell[phase].favorable, 6);
      assert.equal(cell[phase].gainThresholdOnly, true);
    }
  }
  for (const change of [{ processPath:'another' }, { firstExportMs:null }, { exportFrames:191999 }, { stage:'live' },
    { roundMs:rows[0].roundMs+1e-7 }, { pcmSha256:'0'.repeat(64) }, { semanticLayoutHash:'9'.repeat(64) }, { status:'failed' }]) {
    assert.throws(() => summarize([{ ...rows[0], ...change }, ...rows.slice(1)], metadata));
  }
  for (const change of [{clockStepMs:null},{sink:'speakers'},{launchOptions:{chromiumSandbox:false}}]) {
    const altered = structuredClone(metadata);
    Object.assign(altered.builds.A.host,change);
    assert.throws(() => summarize(rows,altered));
  }
  for (const change of [{scoreHash:'0'.repeat(64)}, {pairs:1}, {config:{...config,warm:0}}, {counts:[1]}]) {
    const altered = structuredClone(metadata);
    Object.assign(altered.builds.I,change);
    assert.throws(() => summarize(rows,altered));
  }
  const unsafe = structuredClone(metadata);
  unsafe.builds.D.host.launchOptions.args.push('--no-sandbox');
  assert.throws(() => summarize(rows,unsafe));
  const output = [];
  await collect({ metadata, log:{ append:row => output.push(row) }, signal:new AbortController().signal,
    sample:simulatedPower(), run:row => assert.equal(row.buildHash, rows[output.length].buildHash) });
  assert.deepEqual(output.map(r => [r.arm,r.status]), rows.map(r => [r.arm,r.status]));
});
