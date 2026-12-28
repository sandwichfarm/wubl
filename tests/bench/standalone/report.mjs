import { summarizeCapacity } from '../sweep/capacity.mjs';
import { evidenceFor } from './evidence.mjs';
import { detail } from './measurements.mjs';
import { pairedDeltas, playbackPairs, sustainedPairs } from './pairs.mjs';
import { criteria } from './criteria.mjs';
import { budgets, schedule, series } from './plan.mjs';
import { approvedPlan, chargedMs, minute } from './journal.mjs';

// Raw rows and hashes stay unchanged. Only a checked copy enters the
// existing pairwise capacity checker. A crash or absent observation cannot
// silently reduce four registered trials to three convenient successes.
function capacityView({job, row, issue}, measurement, trackLimit) {
  if (issue) return {
    arm:job.arm, N:job.count, trial:job.trial, secs:job.kind === 'sustained' ? 300 : 15,
    channel:job.target === 'desktop' ? 'electron-native' : 'chromium',
    throttle:1, throttleScope:'page', mode:'lock', layout:'acid', trackLimit,
    failed:true, error:issue,
  };
  const clean = status => status === 'unverifiable' ||
    (status === 'clean' && !measurement.within40) ? null : status === 'clean';
  return {
    ...row, layoutHash:row.semanticLayoutHash, clean:clean(measurement.steady),
    cleanFromStart:clean(measurement.fromStart),
  };
}

export function capacityTables(records, rows, kind = 'capacity') {
  const capacity = records.filter(r => r.job.kind === kind);
  const indexed = new Map(rows.map(row => [row.id, row]));
  const trackLimit = capacity.find(r => !r.issue)?.row.trackLimit ?? 64;
  const view = capacity.map(r => capacityView(r,indexed.get(r.job.id),trackLimit));
  const sustained = kind === 'sustained';
  const pairs = sustained ? sustainedPairs : [...playbackPairs,'RI','IP'];
  return Object.fromEntries(pairs.map(pair => {
    const control = /[PR]/.test(pair);
    const group = view.filter(row => pair.includes(row.arm) && (!control || [32,64].includes(row.N)));
    const base = { within40:true, minSeconds:sustained ? 300 : 15 };
    const steady = summarizeCapacity(group, base);
    const fromStart = summarizeCapacity(group, { ...base, fromStart:true });
    return [pair, { steady, fromStart }];
  }));
}

function statuses(records) {
  const result = {};
  for (const name of series) {
    const selected = records.filter(r => r.job.series === name);
    const missing = selected.filter(r => r.status === 'unstarted').map(r => r.job.id);
    const unverified = selected.filter(r => r.issue).map(r => r.job.id);
    const failed = selected.filter(r => r.status === 'failed').map(r => r.job.id);
    const attempted = selected.filter(r => r.started).length;
    const accountingIncomplete = selected.filter(r => r.process?.issue ||
      r.external?.entries.some(entry => entry.accountingIssue)).map(r => r.job.id);
    const complete = !unverified.length && !accountingIncomplete.length;
    result[name] = {
      scheduled:selected.length, attempted, verified:selected.length-unverified.length,
      missing, unverified, failed, accountingIncomplete, complete,
    };
  }
  return result;
}

function aggregateStatuses(records, plan) {
  const result = {};
  for (const kind of ['acid','diagnostics']) {
    const record = records.find(r => r.job.kind === kind);
    const positions = kind === 'acid' ? plan.rows.filter(r => r.group === kind) : plan.diagnostics;
    result[kind] = positions.map((spec, i) => {
      const row = record.external?.entries[i];
      return {
        id:spec.trial ?? spec.id, status:row?.status ?? record.status,
        reason:row?.issue ?? row?.reason ?? record.issue, accountingIssue:row?.accountingIssue,
      };
    });
  }
  return result;
}

function budgetUse(state) {
  return Object.fromEntries(Object.keys(budgets).map(name => [name, {
    chargedMs:chargedMs(state, name), limitMs:budgets[name] * minute,
  }]));
}

function failureCensus(rows, tables) {
  const result = [];
  const views = {A:'AI',B:'AB',C:'CI',D:'DI',E:'DE',F:'DF',I:'AI',W:'IW',M:'IM',P:'IP',R:'RI'};
  for (const target of ['browser','desktop']) {
    const channel = target === 'desktop' ? 'electron-native' : 'chromium';
    const selected = rows.filter(r => r.kind === 'capacity' && r.target === target);
    for (const arm of new Set(selected.map(r => r.arm))) {
      const failures = selected.filter(r => r.arm === arm && (r.failure || r.status === 'failed' || r.fromStart === 'dirty'));
      const pair = views[arm];
      const playback = tables[pair].fromStart.find(group => group.scenario.channel === channel);
      const highestMatched = playback.arms.find(r => r.arm === arm).highestTestedClean;
      const failedCounts = failures.map(r => r.count).filter(n => n > (highestMatched ?? 0));
      result.push({
        target, arm, pair, highestMatched, nextObservedFailure:failedCounts.length ? Math.min(...failedCounts) : null,
        failures:failures.map(r => r.id),
      });
    }
  }
  return result;
}

export function summarize(out, state) {
  const selected = new Map(evidenceFor(out, state).map(r => [r.job.id, r]));
  const plan = approvedPlan();
  const records = schedule().map(job => selected.get(job.id) ??
    { job, status:'unstarted', issue:'Unstarted' });
  const rows = records.map(detail);
  const status = statuses(records);
  const capacity = capacityTables(records, rows);
  const comparisons = pairedDeltas(rows);
  return {
    format:state.format, begin:state.begin, deadline:state.deadline, limits:state.limits,
    settings:state.settings, harnessDigest:state.manifest.harnessDigest,
    planDigest:state.planDigest, policy:state.manifest.policy, budgetUse:budgetUse(state),
    complete:Object.values(status).every(s => s.complete), series:status,
    scheduledObservations:plan.rows.length, aggregateStatuses:aggregateStatuses(records,plan),
    rows, capacity, sustained:capacityTables(records, rows, 'sustained'),
    comparisons, criteria:criteria(comparisons, capacity, rows), failureCensus:failureCensus(rows,capacity),
  };
}
