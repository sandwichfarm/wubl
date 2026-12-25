import { summarizeCapacity } from '../sweep/capacity.mjs';
import { evidenceFor } from './evidence.mjs';
import { detail, pairedDeltas } from './measurements.mjs';
import { schedule, series } from './plan.mjs';

// Raw rows and full hashes stay unchanged. Only a checked copy enters the
// existing pairwise capacity checker. A crash without a row is contrary
// evidence too. Sessions that could not start remain explicit missing cells.
function projectionView(records) {
  const capacity = records.filter(r => r.job.kind === 'capacity');
  const trackLimit = capacity.find(r => !r.issue)?.row.trackLimit ?? 64;
  return capacity.filter(r => r.started || r.row).map(({job, row, issue}) => {
    if (!issue) return { ...row, layoutHash:row.semanticLayoutHash };
    return {
      arm:job.arm, N:job.count, trial:job.trial, secs:15,
      channel:job.target === 'desktop' ? 'electron-native' : 'chromium',
      throttle:1, throttleScope:'page', mode:'lock', layout:'acid', trackLimit,
      failed:true, error:issue,
    };
  });
}

export function capacityTables(records) {
  const view = projectionView(records);
  const pairs = ['AD','CD','DE','DF'];
  return Object.fromEntries(pairs.map(pair => {
    const rows = view.filter(row => pair.includes(row.arm));
    const base = { within40:true, minSeconds:15 };
    const steady = summarizeCapacity(rows, base);
    const fromStart = summarizeCapacity(rows, { ...base, fromStart:true });
    return [pair, { steady, fromStart }];
  }));
}

export function summarize(out, state) {
  const records = evidenceFor(out, state);
  const rows = records.map(detail);
  const expected = schedule();
  const statuses = {};
  for (const name of series) {
    const selected = rows.filter(r => r.series === name);
    const attempted = records.filter(r => r.job.series === name && r.started).length;
    const missing = expected.filter(job => job.series === name && !selected.some(r => r.id === job.id));
    const unverified = selected.filter(r => r.issue).map(r => r.id);
    const failed = selected.filter(r => r.status === 'failed').map(r => r.id);
    statuses[name] = {
      scheduled:selected.length+missing.length, attempted,
      verified:selected.length-unverified.length, missing:missing.map(job => job.id),
      unverified, failed, complete:!missing.length && !unverified.length,
    };
  }
  return {
    format:state.format, begin:state.begin, deadline:state.deadline, limits:state.limits,
    settings:state.settings, harnessDigest:state.manifest.harnessDigest,
    complete:Object.values(statuses).every(s => s.complete), series:statuses,
    rows, capacity:capacityTables(records), comparisons:pairedDeltas(rows),
  };
}
