import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { followupPlan, checkFrozen, validateVariants } from './hypothesis.mjs';
import { jobsFor, locked, recoverAttempts, verifyJournal, writeJson } from './journal.mjs';
import { inspectBuilds, manifest, readJson, sha } from './manifest.mjs';
import { executeSequence } from './operator.mjs';
import { roundJournal, roundReport, roundRoot, verifyRound } from './rounds.mjs';

function history(base, { round, baseline, evidence }) {
  const initial = readJson(join(base,'journal.json'));
  verifyJournal(base,initial);
  assert.ok(!jobsFor(initial,{}).length && !initial.attempts.some(r => r.status === 'running'),
    'Finish the base matrix first');
  const available = [initial.manifest];
  if (round === 2) {
    const dir = roundRoot(base,1);
    const state = readJson(join(dir,'journal.json'));
    const plan = readJson(join(dir,'plan.json'));
    verifyRound(plan,state);
    assert.deepEqual(state.treatments.before,initial.manifest);
    assert.ok(state.attempts.length === plan.jobs.length && !state.attempts.some(r => r.status === 'running'),
      'Finish the first round');
    available.push(state.treatments.after);
  }
  const prior = roundRoot(base,baseline);
  assert.equal(sha(readFileSync(join(prior,evidence.path))),evidence.sha256,'Prior measurements changed');
  const priorState = readJson(join(prior,'journal.json'));
  const measured = priorState.attempts.filter(a => ['recorded','failed'].includes(a.status) && a.rawSha256);
  assert.ok(measured.some(a => evidence.path === 'report.json' ||
    evidence.path === join(a.dir, a.job.kind === 'diagnostics' ? 'diagnostics' : '', 'raw.jsonl') &&
      a.rawSha256 === evidence.sha256), 'No supporting measurement');
  return available[baseline];
}

function register(dir, plan, treatments, now) {
  mkdirSync(dir, {recursive:true, mode:0o700});
  const journal = join(dir,'journal.json'), approved = join(dir,'plan.json');
  if (!existsSync(approved)) writeJson(approved,plan);
  assert.deepEqual(readJson(approved),plan,'Do not replace an approved hypothesis');
  const state = existsSync(journal) ? readJson(journal) : roundJournal(plan,treatments,now);
  verifyRound(plan,state);
  assert.deepEqual(state.treatments,treatments,'Changed application between attempts');
  recoverAttempts(dir,state,now);
  const save = () => writeJson(journal,state);
  save();
  return {state,save};
}

// Only a completed initial study permits a round. A frozen baseline may
// reside outside the current checkout, so verify its exact measured files
// against the initial registration instead of rebuilding it from new HEAD.
export async function tune(options, signal, io = {}) {
  const { out:base, before, after, hypothesis } = options;
  const plan = followupPlan(readJson(hypothesis));
  const frozen = history(base,plan.hypothesis);
  const current = (io.inspect ?? inspectBuilds)(readJson(before).builds);
  checkFrozen(before,frozen,current.I);
  const treatments = { before:frozen, after:(io.measurement ?? manifest)(after) };
  validateVariants(plan,treatments.before,treatments.after);
  if (!options.execute) return plan;
  const dir = roundRoot(base,plan.hypothesis.round);
  const journal = register(dir,plan,treatments,(io.now ?? Date.now)());
  const pending = plan.jobs.slice(journal.state.attempts.length);
  const launches = pending.map(job => ({job, config:options[job.variant], manifest:treatments[job.variant]}));
  await executeSequence({out:dir,study:base,signal},journal,launches,io);
  return roundReport(dir);
}

export async function runTune(args, interruptible) {
  const options = Object.fromEntries(['out','before','after','hypothesis'].map(key => [key,{type:'string'}]));
  const { values } = parseArgs({args,options:{...options,execute:{type:'boolean'}}});
  for (const key of Object.keys(options)) {
    assert.ok(values[key], 'Missing --'+key);
    values[key] = resolve(values[key]);
  }
  return locked(values.out, () => interruptible(signal => tune(values,signal)));
}
