import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { followupPlan, matchedTreatments, roundMinutes, validateVariants } from './hypothesis.mjs';
import { minute, validateAttempts, writeJson } from './journal.mjs';
import { readJson, sha } from './manifest.mjs';
import { compare } from './pairs.mjs';
import { detail } from './measurements.mjs';
import { deadlineMargin } from './criteria.mjs';
import { evidenceFor } from './evidence.mjs';

export const roundRoot = (base, round) => round ? join(base,'rounds',String(round)) : base;

export function roundJournal(plan, treatments, begin) {
  const end = begin + roundMinutes * minute;
  return {
    format:2, begin, deadline:Math.min(end,treatments.after.deadlineUnixMs ?? Infinity),
    budgets:{round:roundMinutes}, origins:{}, limits:{}, attempts:[], treatments,
    planDigest:sha(JSON.stringify(plan)),
  };
}

export function verifyRound(plan,state) {
  const { treatments, begin } = state;
  const expected = roundJournal(plan, treatments, begin);
  assert.deepEqual(plan, followupPlan(plan.hypothesis), 'Follow-up plan changed');
  assert.equal(state.planDigest, expected.planDigest, 'Hypothesis changed');
  assert.equal(state.deadline, expected.deadline, 'Round deadline changed');
  assert.deepEqual(state.budgets, expected.budgets);
  validateVariants(plan, treatments.before, treatments.after);
  assert.ok(state.attempts.every(a => !a.replacement), 'No optimization retries');
  validateAttempts(state, plan.jobs);
}

function checkedPairs(rows, processor) {
  const eligible = [];
  const rejected = [];
  for (let trial=1; trial<=4; trial++) {
    const pair = rows.filter(r => r.trial === trial);
    const [before, after] = ['before','after'].map(variant => pair.find(r => r.variant === variant));
    try {
      assert.ok(before.values && after.values, 'Incomplete trial');
      matchedTreatments(before, after, processor);
      eligible.push({ ...before, arm:'b' },{ ...after, arm:'a' });
    } catch (error) {
      rejected.push({ trial, reason:String(error.message).slice(0,400) });
    }
  }
  const metrics = eligible.length ? compare(eligible,'ba') : null;
  return { rejected, metrics, margin:metrics ? deadlineMargin(metrics) : null };
}

export function roundReport(dir) {
  const plan = readJson(join(dir,'plan.json'));
  const state = readJson(join(dir,'journal.json'));
  verifyRound(plan,state);
  const records = new Map();
  for (const [variant,manifest] of Object.entries(state.treatments)) {
    const attempts = state.attempts.filter(a => a.job.variant === variant);
    for (const record of evidenceFor(dir,{manifest,attempts})) records.set(record.job.id,record);
  }
  const rows = plan.jobs.map(job => detail(records.get(job.id) ?? {job,status:'unstarted',issue:'Unstarted'}));
  const result = checkedPairs(rows,plan.hypothesis.processor);
  const report = {
    begin:state.begin, deadline:state.deadline, hypothesis:plan.hypothesis, paused:state.paused,
    complete:result.metrics?.matched === 4 && rows.every(r => !r.accounting?.issue && r.status === 'recorded'),
    rows, ...result,
  };
  writeJson(join(dir,'report.json'),report);
  return report;
}

export function reviewRounds(base, initial) {
  const summaries = [];
  const prior = [initial];
  for (const number of [1,2]) {
    const root = roundRoot(base,number);
    if (!existsSync(join(root,'journal.json'))) continue;
    const state = readJson(join(root,'journal.json'));
    const { hypothesis } = readJson(join(root,'plan.json'));
    assert.equal(number, hypothesis.round);
    assert.equal(number, prior.length, 'Previous round missing');
    assert.deepEqual(state.treatments.before, prior[hypothesis.baseline], 'Changed starting build');
    const report = roundReport(root);
    summaries.push({round:number,complete:report.complete,rejected:report.rejected});
    prior.push(state.treatments.after);
  }
  return summaries;
}
