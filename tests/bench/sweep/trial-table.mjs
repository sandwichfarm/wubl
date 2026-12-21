// One row per observation. Retain overloaded runs, errors and absence of evidence.
import { pathToFileURL } from 'node:url';
import { scopeOf } from './throttle-targets.mjs';
import { readInputs, withinForty } from './capacity.mjs';
import { validClockProof } from './clock-proof.mjs';
import { metrics } from './metrics.mjs';
import { classification, matchingIssues } from './report.mjs';

function cell(value) {
  if (value==null) return '';
  if (typeof value==='number') return Number.isFinite(value) ? String(value) : '';
  const text=String(value).replace(/[\r\n]/g,' ');
  // Treat labels and errors from imported logs as text when opened in a spreadsheet.
  const safe=/^[\s\u0000-\u001f]*[=+@-]/.test(text) ? "'"+text : text;
  return /[",]/.test(safe) ? '"'+safe.replaceAll('"','""')+'"' : safe;
}

function trial(row) {
  const {channel,throttle,mode,layout,trackLimit,N,trial,arm,secs,driver,version}=row;
  const clock=validClockProof(row.clockProof,channel==='electron-native',mode==='lock'?40:null);
  return {
    channel,throttle,throttleScope:scopeOf(row),rendererSessions:row.throttleTargets?.sessions,mode,layout,trackLimit,N,tracks:row.built?.tracks,trial,arm,secs,
    fromPlay:classification(row,'cleanFromStart'),steady:classification(row),
    within40:clock && Number.isFinite(row.horizonMax) ? withinForty(row) : null,
    audioSec:row.audioSec,streaming:row.streaming,blocks:row.scheduled,moduleSends:row.moduleSends,moduleReplies:row.moduleReplies,
    ...metrics(row),
    driver,version,runtime:row.placement,sinkStageRequests:row.sinkStageRequests,
    buildHash:row.buildHash,helperHash:row.helperHash,layoutHash:row.layoutHash,
    invalid:[row.error,row.readyErr,...(row.invalid??[]),...(row.pageErrors??[])].filter(Boolean).join(' / '),
    matchingIssues:matchingIssues(row).join(' / '),
  };
}

export function trialTable(rows) {
  if (!rows.length) throw Error('Expected at least one sweep observation');
  const records=rows.map(trial);
  const fields=Object.keys(records[0]);
  return [fields.join(','),...records.map(r=>fields.map(k=>cell(r[k])).join(','))].join('\n')+'\n';
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { process.stdout.write(trialTable(readInputs(process.argv.slice(2)))); }
  catch(e) { console.error(String(e)); process.exitCode=1; }
}
