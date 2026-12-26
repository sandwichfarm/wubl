// The outer operator owns attempts. This one-shot child never resumes, retries or creates replacements.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { machine, busyPct } from '../standalone/machine.mjs';
import { harnessDigest, readJson, sha } from '../standalone/manifest.mjs';
import { artifactArm, budgets, settings } from '../standalone/plan.mjs';
import { evidence, pairedCosts, verdict } from './compare.mjs';
import { authoring, readBuild, treeSizes } from './inventory.mjs';
import { schedule, planner, profiling, qualified } from './plan.mjs';
import { browserCode, browserServices, trial } from './studio.mjs';

const sizeLimit = 64 * 1024 ** 2;
const second = 1000;

function reason(error) {
  // Exception bodies can contain source text, CDP endpoints, arguments or machine paths.
  const text = error?.message ?? '';
  process.stderr.write('Diagnostic error ' + text.slice(0, 800).replace(/[\r\n]+/g, ' ') + '\n');
  const known = ['Probe timeout','Bad hello','Wrong guest digest','Wrong binding','Wrong interval','Wrong PCM',
    'PCM differs','Guest fault','Configuration failed','Warm score mismatch','Introduction limit','Response limit',
    'Ownership mismatch','Aliased output','Missing Studio build','Missing planner execution proof','Supply FLOW_TOKENIZER_ROOT',
    'Wrong tokenizer lock','diagnostic data limit','Wrong effect digest','Wrong policy registration count'];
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

function sidecars(dir, id) {
  const entries = [];
  for (const name of ['process.json','graph.json']) {
    const file = join(dir,id,name);
    if (!existsSync(file)) continue;
    const data = readFileSync(file);
    entries.push({ name, bytes:data.length, sha256:sha(data) });
  }
  return entries;
}

// A trace spike can exhaust the raw ceiling. Keep the failed attempt and
// enough space for every remaining scheduled position, then stop the child.
function fitRecord(row, spec, available) {
  const line = JSON.stringify(row) + '\n';
  const bytes = Buffer.byteLength(line);
  if (bytes <= available) return { row, line, bytes };
  const failed = {
    ...spec, trial:row.trial, stage:row.stage, harnessDigest:row.harnessDigest, files:row.files,
    status:'failed', reason:'diagnostic data limit', omittedBytes:bytes, originalStatus:row.status,
  };
  const notice = JSON.stringify(failed) + '\n';
  if (Buffer.byteLength(notice) > available) throw Error('diagnostic data limit');
  return { row:failed, line:notice, bytes:Buffer.byteLength(notice), overflow:true };
}

export function record(dir, summary, limit = sizeLimit) {
  const digest = createHash('sha256');
  let bytes = 0;
  return observation => {
    const spec = summary.plan[summary.rows.length];
    assert.equal(observation.id, spec.id, 'Unexpected diagnostic observation');
    const tail = (summary.plan.length - summary.rows.length - 1) * 1024;
    const entry = fitRecord(observation, spec, limit - bytes - tail);
    const { row, line } = entry;
    const costs = evidence(row);
    bytes += entry.bytes;
    appendFileSync(join(dir,'raw.jsonl'), line, { mode:0o600 });
    summary.raw = { bytes, sha256:digest.update(line).copy().digest('hex') };
    summary.rows.push({ ...spec, status:row.status, reason:row.reason, stage:row.stage });
    summary.costs.push(...costs);
    checkpoint(dir, summary);
    if (entry.overflow) throw Error(row.reason);
  };
}

function sources(config) {
  const manifest = readJson(config);
  const variants = {};
  for (const arm of 'ABCDI') {
    const source = manifest.builds[arm];
    variants[arm] = { source, arm };
    if ('AI'.includes(arm)) {
      variants[arm+'-plain'] = { source:{ ...source, dist:source?.plainDist }, arm };
    }
  }
  return { variants, policy:manifest.policy };
}

function inventory(config, dir, summary) {
  const { variants, policy } = sources(config);
  const builds = {};
  for (const [key,{source,arm}] of Object.entries(variants)) {
    try {
      const row = readBuild(source, arm);
      const sizes = treeSizes(row.dist);
      const payload = JSON.stringify(sizes.files) + '\n';
      if (Buffer.byteLength(payload) > 4 * 1024 ** 2) throw Error('asset inventory too large');
      writeFileSync(join(dir, key+'-assets.json'), payload, { flag:'wx', mode:0o600 });
      summary.builds[key] = {
        revision:row.revision, buildHash:row.buildHash, assetsHash:sha(payload),
        files:sizes.files.length, bytes:sizes.bytes, gzip:sizes.gzip,
      };
      builds[key] = row;
    } catch (error) {
      summary.builds[key] = { unavailable:reason(error) };
    }
  }
  try { summary.authoring = authoring(process.env.FLOW_TOKENIZER_ROOT); }
  catch (error) { summary.authoring = { unavailable:reason(error) }; }
  assert.equal(typeof policy.workers, 'boolean');
  return { builds, policy };
}

function identity(row, builds) {
  const proof = key => ({ revision:builds[key].revision, buildHash:builds[key].buildHash });
  if (row.series === 'planner') {
    Object.assign(row, { beforeBuild:proof('A'), afterBuild:proof('I'), version:process.version, driver:'node' });
    return;
  }
  const key = artifactArm(row.arm) + (row.distVariant === 'plain' ? '-plain' : '');
  if (!builds[key]) throw Error('Missing Studio build');
  Object.assign(row, proof(key), { channel:'chromium', driver:'muted-web' });
  return builds[key];
}

async function observe(spec, ctx) {
  const { builds, summary, api } = ctx;
  const local = AbortSignal.timeout(profiling(spec) ? 150_000 : 125_000);
  const signal = AbortSignal.any([ctx.signal, local]);
  const before = api.machine();
  const row = { ...spec, trial:spec.round, before, stage:'identity', harnessDigest:summary.harnessDigest };
  try {
    if (before.power !== 'ac') return { ...row, status:'interrupted', reason:'AC unavailable' };
    const build = identity(row, builds);
    if (!qualified(spec, summary.rows)) return { ...row, status:'blocked', reason:'16-guest qualification failed' };
    row.stage = spec.series;
    if (spec.series === 'planner') Object.assign(row, await api.planner(builds, signal));
    else await api.trial(build, { ...ctx, row, signal, dir:join(ctx.dir, row.id) });
    signal.throwIfAborted();
    Object.assign(row, verdict(row));
  } catch (error) {
    row.status = ctx.signal.aborted ? 'interrupted' : row.stage === 'identity' ? 'unavailable' : 'failed';
    row.reason = ctx.signal.reason ?? (local.aborted ? 'observation timeout' : reason(error));
  }
  const after = api.machine();
  if (after.power !== 'ac') {
    row.status = 'interrupted';
    row.reason = 'AC unavailable';
  }
  return { ...row, after, busyPct:busyPct(before, after), files:sidecars(ctx.dir, row.id) };
}

function watch(stop, deadline, samples, snapshot) {
  const shutdown = () => stop.abort('operator interruption');
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  const alarm = setTimeout(() => stop.abort('deadline'), Math.max(0, deadline-Date.now()-5000));
  const monitor = setInterval(() => {
    const sample = snapshot();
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

function verify(ctx, config) {
  const { summary } = ctx;
  const { variants } = sources(config);
  for (const [key, build] of Object.entries(ctx.builds)) {
    const { source, arm } = variants[key];
    if (readBuild(source, arm).buildHash !== build.buildHash) return 'build changed';
  }
  if (ctx.api.harnessDigest() !== summary.harnessDigest) return 'harness changed';
  if (sha(readFileSync(config)) !== summary.configDigest) return 'manifest changed';
  if (summary.authoring.unavailable || summary.rows.some(r => r.status !== 'ok')) return 'incomplete controls';
  return ctx.signal.aborted ? ctx.signal.reason : null;
}

async function collect(ctx, config) {
  const { deadline, summary, signal, write, api } = ctx;
  const code = await api.browserCode();
  const services = await api.browserServices();
  for (const spec of summary.plan) {
    if (signal.aborted) return signal.reason;
    const reserve = profiling(spec) ? 45 : 10;
    if (Date.now() + reserve*second >= deadline) return 'deadline';
    const row = await observe(spec, { ...ctx, code, services });
    write(row);
    if (row.status === 'interrupted') return row.reason;
  }
  return verify(ctx, config);
}

function finish(summary, ctx) {
  for (const spec of summary.plan.slice(summary.rows.length)) {
    ctx.write({ ...spec, status:'unstarted', stage:'pending', reason:summary.stop,
      trial:spec.round, harnessDigest:summary.harnessDigest });
  }
  summary.pairs = pairedCosts(summary.costs, summary.plan);
  summary.end = Date.now();
  summary.complete = !summary.stop && summary.end <= summary.deadline && summary.rows.length === summary.planned;
  checkpoint(ctx.dir, summary);
}

const runtime = { machine, browserCode, browserServices, planner, trial, inventory, harnessDigest, schedule };

export async function collectDiagnostics(config, dir, overrides = {}) {
  const api = { ...runtime, ...overrides };
  assert.ok(config && dir && process.env.FLOW_MATRIX === '1', 'Run through the standalone measurement operator');
  const begin = Date.now(), limit = Number(process.env.FLOW_DEADLINE_UNIX_MS);
  assert.ok(Number.isSafeInteger(limit) && limit > begin, 'Missing measurement deadline');
  assert.equal(process.env.WUBL_BENCH_HARDWARE, '0', 'Diagnostics use muted Web only');
  const deadline = Math.min(begin + budgets.diagnostics*60*second, limit);
  mkdirSync(dir, { mode:0o700 });
  const plan = api.schedule();
  const summary = {
    begin, deadline, complete:false, planned:plan.length, plan, harnessDigest:api.harnessDigest(),
    configDigest:sha(readFileSync(config)), settings, rows:[], costs:[], builds:{}, raw:null, samples:[],
  };
  checkpoint(dir, summary);
  const controller = new AbortController();
  const cleanup = watch(controller, deadline, summary.samples, api.machine);
  const ctx = { summary, api, dir, deadline, signal:controller.signal, write:record(dir, summary) };
  try {
    const settings = api.inventory(config, dir, summary);
    summary.stop = await collect({ ...ctx, ...settings }, config);
  } catch (error) {
    summary.stop = controller.signal.reason ?? reason(error);
  } finally {
    cleanup();
    finish(summary, ctx);
  }
  return summary;
}

export async function runCommand([config,dir], collect = collectDiagnostics) {
  assert.ok(config && dir, 'Expected a manifest and an unused output path');
  const result = await collect(resolve(config), resolve(dir));
  return result.complete ? 0 : 1;
}

if (import.meta.main) process.exitCode = await runCommand(process.argv.slice(2));
