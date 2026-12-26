import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { readJson, readRows, sha } from './manifest.mjs';
import { artifactArm, settings } from './plan.mjs';
import { acidSchedule } from './order.mjs';
import { accounting, processEvidence } from './resources.mjs';
import { summarize as acidSummary } from '../acid-flow/report.mjs';
import { schedule as diagnosticPlan } from '../flow-diagnostics/plan.mjs';
import { evidence as diagnosticCosts, pairedCosts, verdict } from '../flow-diagnostics/compare.mjs';
import { checkProbe } from '../flow-diagnostics/studio.mjs';
import { replayObservation } from './capacity-observation.mjs';

const published = object => JSON.parse(JSON.stringify(object));

function entries(plan, rows) {
  return plan.map((expected, i) => {
    const row = rows[i];
    const match = row && Object.keys(expected).every(key =>
      JSON.stringify(row[key]) === JSON.stringify(expected[key]));
    const status = match ? row.status : row ? 'order mismatch' : 'unstarted';
    return { ...expected, status, reason:row?.reason };
  });
}

function diagnosticReceipt(root, row, entry, summary) {
  const dir = join(root,entry.id);
  const files = new Set();
  for (const {name, bytes, sha256} of row.files ?? []) {
    assert.ok(['process.json','graph.json'].includes(name) && !files.has(name), 'Unknown sidecar');
    const data = readFileSync(join(dir,name));
    assert.equal(data.length, bytes, 'Changed diagnostic byte count');
    assert.equal(sha(data), sha256, 'Changed diagnostic sidecar');
    files.add(name);
  }
  if (!['ok','partial'].includes(row.status)) return;
  assert.equal(row.harnessDigest, summary.harnessDigest);
  if (entry.series === 'planner') {
    assert.equal(row.beforeBuild.buildHash, summary.builds.A.buildHash);
    assert.equal(row.afterBuild.buildHash, summary.builds.I.buildHash);
    return;
  }
  const key = artifactArm(entry.arm) + (entry.distVariant === 'plain' ? '-plain' : '');
  const build = summary.builds[key];
  assert.equal(row.buildHash, build.buildHash);
  assert.equal(row.revision, build.revision);
  assert.ok(files.has('process.json'),'Missing diagnostic process receipt');
  const { windows, terminal } = processEvidence(dir,'browser',row.version);
  assert.equal(row.accounting.terminal,terminal.ok,'Diagnostic terminal evidence changed');
  assert.deepEqual(row.accounting.window,windows.profile);
  if (!terminal.ok) entry.accountingIssue = 'Unverified diagnostic exit';
  if (row.observation) {
    assert.ok(files.has('graph.json'));
    assert.deepEqual(row.observation,published(replayObservation(readJson(join(dir,'graph.json')))));
  }
  if (row.observations) {
    const probe = structuredClone(row);
    checkProbe(probe);
    assert.deepEqual(probe.observations,row.observations);
  }
  assert.equal(verdict(row).status,row.status,'Diagnostic verdict differs');
}

function diagnostics(root, rows, result, manifest) {
  const plan = diagnosticPlan();
  const summary = readJson(join(root, 'summary.json'));
  assert.deepEqual(summary.plan, plan, 'Diagnostic schedule changed');
  assert.deepEqual(summary.settings, settings);
  assert.equal(summary.harnessDigest, manifest.harnessDigest);
  assert.equal(summary.configDigest, manifest.configDigest);
  assert.equal(summary.planned, plan.length);
  assert.equal(summary.rows.length, rows.length);
  const bytes = readFileSync(join(root, 'raw.jsonl'));
  assert.equal(summary.raw.sha256, sha(bytes));
  assert.equal(summary.raw.bytes, bytes.length);
  assert.deepEqual(entries(plan, summary.rows), result.entries, 'Diagnostic statuses changed');
  for (const [name, inventory] of Object.entries(summary.builds)) {
    if (inventory.unavailable) continue;
    const [arm, variant] = name.split('-');
    const build = manifest.builds[arm];
    assert.equal(inventory.buildHash, (variant === 'plain' ? build.plain : build.browser).buildHash);
    assert.equal(inventory.revision, build.revision);
    assert.equal(inventory.assetsHash, sha(readFileSync(join(root, name + '-assets.json'))));
  }
  for (const [index,row] of rows.entries()) {
    const entry = result.entries[index];
    try { diagnosticReceipt(root,row,entry,summary); }
    catch (error) { entry.issue = error.message.replaceAll(root,'<diagnostic>').slice(0,400); }
    if (entry.series !== 'planner' && row.status === 'ok' && row.version !== manifest.runtime.browser.version) {
      entry.issue = 'Diagnostic browser changed';
    }
  }
  assert.ok(result.entries.every(e => !e.issue), 'Invalid diagnostic receipt');
  const costs = rows.flatMap(diagnosticCosts);
  assert.deepEqual(summary.costs,published(costs),'Diagnostic costs changed');
  assert.deepEqual(summary.pairs,published(pairedCosts(costs,plan)),'Diagnostic pairs changed');
  assert.equal(summary.complete, true, 'Diagnostics incomplete');
}

function acid(root, rows, result, manifest) {
  const meta = readJson(join(root, 'raw.jsonl.meta.json'));
  assert.deepEqual(readJson(join(root, 'acid-plan.json')), acidSchedule());
  for (const id of ['A','D','I']) {
    const recorded = meta.builds[id];
    assert.equal(recorded.revision, manifest.builds[id].revision);
    assert.equal(recorded.buildHash, manifest.builds[id].browser.buildHash);
    assert.equal(recorded.host.chromium, rows[0].version, 'Different Workbench runtime');
  }
  const summary = readJson(join(root, 'raw.jsonl.summary.json'));
  assert.deepEqual(summary, acidSummary(rows, meta));
  assert.equal(new Set(rows.map(r => r.version)).size, 1, 'Acid browser version changed');
  assert.equal(rows[0].version, manifest.runtime.browser.version, 'Acid browser changed');
  for (const [i, row] of rows.entries()) {
    const coverage = accounting(join(root, dirname(row.processPath)), 'browser', row.version);
    result.entries[i].accountingIssue = coverage.issue;
  }
  result.cleanLive = summary.cleanLive;
  result.comparisons = summary.comparisons;
}

// A single child runs every registered subtrial. Never let a partial child
// result erase the successful prefix, failed attempt or unstarted suffix.
export function aggregate(record, dir, manifest) {
  const diag = record.job.kind === 'diagnostics';
  const root = diag ? join(dir, 'diagnostics') : dir;
  const rows = readRows(join(root, 'raw.jsonl'));
  const plan = diag ? diagnosticPlan() : acidSchedule();
  const result = record.external = {
    file:diag ? 'diagnostics/summary.json' : 'raw.jsonl.summary.json',
    entries:entries(plan, rows), trials:rows.length,
  };
  assert.ok(rows.length <= plan.length, 'Unexpected extra subtrial');
  if (diag) diagnostics(root, rows, result, manifest);
  else acid(root, rows, result, manifest);
  assert.equal(rows.length, plan.length, 'Incomplete trial sequence');
  assert.ok(result.entries.every(item => item.status === 'ok'), 'Failed or misordered subtrials');
}
