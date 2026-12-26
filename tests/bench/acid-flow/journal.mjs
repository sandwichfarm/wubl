import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { artifactArm, budgets, revisions } from '../standalone/plan.mjs';
import { acidSchedule } from '../standalone/order.mjs';
import { busyPct, machine } from '../standalone/machine.mjs';
import { schedule } from './fixture.mjs';

function matrixBuilds(env, workDir) {
  assert.equal(resolve(env.FLOW_ACID_PLAN), resolve(workDir, 'acid-plan.json'));
  const rows = JSON.parse(readFileSync(env.FLOW_ACID_PLAN, 'utf8'));
  assert.deepEqual(rows, acidSchedule(), 'Acid schedule differs from the frozen order');
  const { builds } = JSON.parse(readFileSync(env.FLOW_CONFIG, 'utf8'));
  const selected = {};
  for (const id of ['A','D','I']) {
    const { dist, root, revision } = builds[id];
    assert.ok(isAbsolute(dist) && isAbsolute(root));
    assert.equal(env['DIST_' + id], dist);
    assert.equal(env['ROOT_' + id], root);
    assert.match(revision, /^[a-f0-9]{40}$/);
    if (revisions[id]) assert.equal(revision, revisions[id]);
    assert.ok(workDir !== dist && !workDir.startsWith(dist + sep), 'Benchmark output would change the build');
    selected[id] = { dist, revision };
  }
  assert.equal(new Set(Object.values(selected).map(s => s.dist)).size, 3);
  return selected;
}

export function options(env, now = Date.now()) {
  const deadline = Number(env.FLOW_DEADLINE_UNIX_MS);
  assert(Number.isSafeInteger(deadline) && deadline > now, 'A future operator deadline is required');
  assert.equal(env.FLOW_MATRIX, '1', 'Run Acid through the standalone benchmark operator');
  assert.equal(env.WUBL_BENCH_HARDWARE, '0', 'Hardware output prohibited');
  assert.equal(env.WUBL_TEST_CLOCK, '1');
  assert.equal(env.WUBL_TEST_HIDDEN, '1');
  assert.equal(env.CHANNEL, 'chromium');
  assert(env.FLOW_ACID_PLAN && env.FLOW_CONFIG && env.OUT && env.TEST_RUN_DIR, 'Missing Acid operator paths');
  const out = resolve(env.OUT), workDir = resolve(env.TEST_RUN_DIR);
  assert.equal(out, resolve(workDir, 'raw.jsonl'));
  const builds = matrixBuilds(env, workDir);
  return { builds, out, workDir, deadline: Math.min(deadline, now + budgets.acid * 60_000) };
}

export function journal(out, maxBytes = 1024 * 1024) {
  const meta = out + '.meta.json', summary = out + '.summary.json';
  mkdirSync(dirname(out), { recursive: true });
  assert(!existsSync(meta) && !existsSync(summary), 'Acid report exists');
  writeFileSync(out, '', { flag: 'wx' });
  let bytes = 0;
  return {
    metadata(data) { writeFileSync(meta, JSON.stringify(data) + '\n', { flag: 'wx' }); },
    summary(data) { writeFileSync(summary, JSON.stringify(data) + '\n', { flag: 'wx' }); },
    append(row) {
      const line = JSON.stringify(row) + '\n';
      bytes += Buffer.byteLength(line);
      assert(bytes < maxBytes, 'Acid evidence exceeded the per-file limit');
      appendFileSync(out, line, { flush: true });
    },
  };
}

// A failure should leave a useful row even if it happens before the final scene digest.
// Keep details and stack traces in the private operator log. Only publish the interrupted stage.
export async function collect({ metadata, log, signal, run, sample = machine }) {
  const rows = [];
  for (const trial of metadata.builds ? acidSchedule() : schedule()) {
    signal.throwIfAborted();
    const before = sample();
    assert.equal(before.power, 'ac', 'Acid measurements require AC power');
    const build = metadata.builds?.[artifactArm(trial.arm)] ?? metadata;
    const row = { ...trial, buildHash: build.buildHash, before, stage: 'profile' };
    try {
      await run(row);
      signal.throwIfAborted();
      row.status = 'ok';
    } catch (error) {
      row.status = signal.aborted ? 'interrupted' : 'error';
      console.error('Acid trial failure', trial.pair, trial.arm, trial.count, row.stage, error);
    }
    const after = sample();
    Object.assign(row, { after, busyPct: busyPct(before, after), load1m: after.load[0] });
    if (after.power !== 'ac') row.status = 'interrupted';
    log.append(row);
    rows.push(row);
    signal.throwIfAborted();
    assert.equal(after.power, 'ac', 'Power changed during Acid trial');
  }
  return rows;
}
