// The outer operator owns attempts. This one-shot child never resumes, retries or creates replacements.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { machine, busyPct } from '../standalone/machine.mjs';
import { harnessDigest, readJson, sha } from '../standalone/manifest.mjs';
import { artifactArm, budgets, settings } from '../standalone/plan.mjs';
import { evidence, pairedCosts } from './compare.mjs';
import { authoring, readBuild, treeSizes } from './inventory.mjs';
import { schedule, planner } from './plan.mjs';
import { browserCode, trial } from './studio.mjs';

const sizeLimit = 64 * 1024 ** 2; // Private raw files only. The shared operator also enforces its combined limit.
const second = 1000;

function reason(error) {
  // Keep exception bodies local. They can contain source text, CDP endpoints, arguments or machine paths.
  const text = error?.message ?? '';
  // The operator captures stderr in its excluded local log. Retain the failure context for diagnosis.
  process.stderr.write('Diagnostic error ' + text.slice(0, 800).replace(/[\r\n]+/g, ' ') + '\n');
  const known = ['Probe timeout','Bad hello','Wrong guest digest','Wrong binding','Wrong interval','Wrong PCM',
    'PCM differs','Guest fault','Configuration failed','Warm score mismatch','No frame progress',
    'Missing Studio build','Missing planner execution proof','Supply FLOW_TOKENIZER_ROOT','Wrong tokenizer lock'];
  return known.find(s => text.includes(s)) ?? ({
    AssertionError:'evidence mismatch', TimeoutError:'timeout', AbortError:'interrupted',
    TypeError:'unexpected input',
  })[error?.name] ?? 'operation failed';
}

function checkpoint(dir, summary) {
  const part = join(dir, 'summary.partial');
  writeFileSync(part, JSON.stringify(summary, null, 2) + '\n', { mode:0o600 });
  renameSync(part, join(dir, 'summary.json'));
}

export function record(dir, summary) {
  const digest = createHash('sha256');
  let bytes = 0;
  return row => {
    const line = JSON.stringify(row) + '\n';
    bytes += Buffer.byteLength(line);
    if (bytes > sizeLimit) throw Error('diagnostic data limit');
    appendFileSync(join(dir,'raw.jsonl'), line, { mode:0o600 });
    summary.raw = { bytes, sha256:digest.update(line).copy().digest('hex') };
    summary.rows.push({ series:row.series, round:row.round, arm:row.arm, status:row.status, reason:row.reason });
    summary.costs.push(...evidence(row));
    checkpoint(dir, summary);
  };
}

function inventory(config, dir, summary) {
  const manifest = readJson(config);
  const builds = {};
  for (const arm of 'ABCD') {
    try {
      const row = readBuild(manifest.builds[arm], arm);
      const sizes = treeSizes(row.dist);
      const payload = JSON.stringify(sizes.files) + '\n';
      if (Buffer.byteLength(payload) > 4 * 1024 ** 2) throw Error('asset inventory too large');
      writeFileSync(join(dir, arm+'-assets.json'), payload, { flag:'wx', mode:0o600 });
      summary.builds[arm] = {
        revision:row.revision, buildHash:row.buildHash, assetsHash:sha(payload),
        files:sizes.files.length, bytes:sizes.bytes, gzip:sizes.gzip,
      };
      builds[arm] = row;
    } catch (error) {
      summary.builds[arm] = { unavailable:reason(error) };
    }
  }
  try { summary.authoring = authoring(process.env.FLOW_TOKENIZER_ROOT); }
  catch (error) { summary.authoring = { unavailable:reason(error) }; }
  return builds;
}

function identity(spec, builds) {
  if (spec.series === 'planner') {
    const proof = key => ({ revision:builds[key].revision, buildHash:builds[key].buildHash });
    return { beforeBuild:proof('A'), afterBuild:proof('D'), version:process.version, driver:'node' };
  }
  const { buildHash, revision } = builds[artifactArm(spec.arm)];
  return { buildHash, revision, channel:'chromium', driver:'muted-web' };
}

async function observe(spec, ctx) {
  const { builds, code, digest } = ctx;
  const limit = spec.series === 'memory' ? 150_000 : 125_000;
  const local = AbortSignal.timeout(limit);
  const signal = AbortSignal.any([ctx.signal, local]);
  const before = machine();
  if (before.power !== 'ac') throw Error('AC unavailable');
  const row = { ...spec, trial:spec.round, before, harnessDigest:digest };
  try {
    Object.assign(row, identity(spec, builds));
    const data = spec.series === 'planner' ? await planner(builds, signal) :
      await trial(spec, builds[artifactArm(spec.arm)], signal, code);
    Object.assign(row, data, { status:data.pageErrors ? 'failed' : 'ok' });
    if (data.pageErrors) row.reason = 'Studio page error';
  } catch (error) {
    row.status = ctx.signal.aborted ? 'interrupted' : 'unavailable';
    row.reason = ctx.signal.reason ?? (local.aborted ? 'observation timeout' : reason(error));
  }
  const after = machine();
  if (after.power !== 'ac') {
    row.status = 'interrupted';
    row.reason = 'AC unavailable';
  }
  return { ...row, after, busyPct:busyPct(before, after) };
}

function watch(stop, deadline, samples) {
  const shutdown = () => stop.abort('operator interruption');
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  const alarm = setTimeout(() => stop.abort('deadline'), Math.max(0, deadline-Date.now()-5000));
  const monitor = setInterval(() => {
    const sample = machine();
    samples.push(sample);
    if (sample.power !== 'ac') stop.abort('AC unavailable');
  }, 10_000);
  return () => {
    clearInterval(monitor);
    clearTimeout(alarm);
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
  };
}

async function collect(ctx, config) {
  const { deadline, summary, signal, write } = ctx;
  const code = await browserCode();
  for (const spec of schedule()) {
    if (signal.aborted) return signal.reason;
    const reserve = spec.series === 'memory' ? 45 : 10;
    if (Date.now() + reserve*second >= deadline) return 'deadline';
    const row = await observe(spec, { ...ctx, code, digest:summary.harnessDigest });
    write(row);
    if (row.status === 'interrupted') return row.reason;
  }
  const manifest = readJson(config);
  for (const [arm, build] of Object.entries(ctx.builds)) {
    if (readBuild(manifest.builds[arm], arm).buildHash !== build.buildHash) return 'build changed';
  }
  if (harnessDigest() !== summary.harnessDigest) return 'harness changed';
  if (sha(readFileSync(config)) !== summary.configDigest) return 'manifest changed';
  if (summary.authoring.unavailable || summary.rows.some(r => r.status !== 'ok')) return 'incomplete controls';
  return signal.aborted ? signal.reason : null;
}

async function main(config, dir) {
  assert.ok(config && dir && process.env.FLOW_MATRIX === '1', 'Run through the standalone measurement operator');
  const begin = Date.now(), limit = Number(process.env.FLOW_DEADLINE_UNIX_MS);
  assert.ok(Number.isSafeInteger(limit) && limit > begin, 'Missing measurement deadline');
  assert.equal(process.env.WUBL_BENCH_HARDWARE, '0', 'Diagnostics use muted Web only');
  const deadline = Math.min(begin + budgets.diagnostics*60*second, limit);
  mkdirSync(dir, { mode:0o700 });
  const summary = {
    begin, deadline, complete:false, planned:schedule().length, harnessDigest:harnessDigest(),
    configDigest:sha(readFileSync(config)), settings, rows:[], costs:[], builds:{}, raw:null, samples:[],
  };
  checkpoint(dir, summary);
  const controller = new AbortController();
  const cleanup = watch(controller, deadline, summary.samples);
  try {
    const builds = inventory(config, dir, summary);
    const ctx = { summary, builds, deadline, signal:controller.signal, write:record(dir, summary) };
    summary.stop = await collect(ctx, config);
  } catch (error) {
    summary.stop = controller.signal.reason ?? reason(error);
  } finally {
    cleanup();
    summary.end = Date.now();
    summary.pairs = pairedCosts(summary.costs);
    summary.complete = !summary.stop && summary.end <= deadline && summary.rows.length === summary.planned;
    checkpoint(dir, summary);
    if (!summary.complete) process.exitCode = 1;
  }
}

if (import.meta.main) {
  const [config, dir] = process.argv.slice(2);
  assert.ok(config && dir, 'Expected a manifest and an unused output path');
  await main(resolve(config), resolve(dir));
}
