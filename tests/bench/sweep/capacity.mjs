// Summarize non-overlapping compare.mjs JSONL files without turning isolated wins into capacity claims.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { classification, matchingIssues } from './report.mjs';

const fields = ['QUERY','WUBL_SINK_WORKER','WUBL_RUNTIME_WORKER','PROFILE','WEB_TIMING'];
const key = value => JSON.stringify(value);
const scenario = r => ({ target:r.target ?? r.channel ?? null, channel:r.channel ?? r.target ?? null,
  throttle:r.throttle ?? null, mode:r.mode ?? null, trackLimit:r.trackLimit ?? null, layout:r.layout ?? r.scenario ?? null });
const identity = r => [r.buildHash,r.nativeBuildHash ?? null,r.helperHash ?? null,r.desktopHostHash ?? null,
  r.hashFormat ?? null,r.version ?? null,r.driver ?? null,r.executableHash ?? null,r.runtimeSampleFormat ?? null,r.runtimeSampleHash ?? null,fields.map(name=>r.experiment?.[name] ?? '')];
const unique = values => new Set(values.map(key)).size;
const status = r => {
  const value=classification(r);
  return value==='failed' ? 'invalid' : value==='unverifiable' ? 'incomplete' : value;
};

/** Parse every record, retaining the file and line in errors. */
export function readInputs(files) {
  const rows=[];
  for(const file of files) {
    const lines=readFileSync(file,'utf8').split(/\r?\n/);
    for(const [index,line] of lines.entries()) {
      if(!line.trim()) continue;
      try {
        const row=JSON.parse(line);
        if(!row || typeof row!=='object' || Array.isArray(row)) throw Error('expected a JSON object');
        rows.push(row);
      } catch(error) { throw Error(`${file}:${index+1}: ${error.message}`); }
    }
  }
  return rows;
}

function groupRows(rows) {
  const groups=new Map();
  for(const row of rows) {
    const spec=scenario(row), id=key(spec);
    if(!groups.has(id)) groups.set(id,{scenario:spec,rows:[]});
    groups.get(id).rows.push(row);
  }
  return [...groups.values()];
}

// A compare run identifies a pair by scenario, module count, duration and trial.
function assertNonOverlapping(rows) {
  const seen=new Set();
  for(const row of rows) {
    const id=key([scenario(row),row.N ?? null,row.secs ?? null,row.trial ?? null,row.arm ?? null]);
    if(seen.has(id)) throw Error(`Overlapping records for ${id}; use non-overlapping JSONL files`);
    seen.add(id);
  }
}

function identityIssues(group, arms) {
  const issues=[];
  if(Object.values(group.scenario).some(v=>v===null)) issues.push('scenario is missing target, channel, throttle, mode, track limit or layout');
  if(arms.length!==2) issues.push('exactly two arms are required for matched evidence');
  for(const arm of arms) {
    const evidence=group.rows.filter(r=>r.arm===arm && matchingIssues(r).length===0);
    if(unique(evidence.map(identity))>1) issues.push(`${arm}: build, helper, host, browser, driver or experiment identity changed`);
  }
  return issues;
}

function experimentFlags(row) {
  return Object.fromEntries(fields.map(name=>[name,row.experiment?.[name] ?? '']));
}
function nonRoutingFlags(row) {
  const flags=experimentFlags(row), query=new URLSearchParams(flags.QUERY.replace(/^\?/,''));
  query.delete('sink'); query.delete('kehto'); query.sort();
  return {QUERY:query.toString(),PROFILE:flags.PROFILE,WEB_TIMING:flags.WEB_TIMING};
}
function experimentIssue(rows, allowRoutingDifference) {
  if(unique(rows.map(experimentFlags))===1) return null;
  if(allowRoutingDifference && unique(rows.map(nonRoutingFlags))===1) return null;
  return 'experiment flags differ between arms';
}

function pairIssue(rows, arms, allowRoutingDifference) {
  if(arms.length!==2 || rows.length!==2 || arms.some(arm=>rows.filter(r=>r.arm===arm).length!==1)) return 'missing or duplicate arm';
  const issues=rows.flatMap(r=>matchingIssues(r).map(issue=>`${r.arm}: ${issue}`));
  if(rows.some(r=>r.hashFormat!=='tree-v1')) issues.push('full tree-v1 artifact proof is required');
  if(rows.some(r=>r.experiment?.PROFILE==='1')) issues.push('profiling changes measurement overhead');
  if(issues.length) return issues.join('; ');
  if(unique(rows.map(r=>r.layoutHash))!==1 || unique(rows.map(r=>r.built.tracks))!==1) return 'layout hash or track count differs';
  if(unique(rows.map(r=>r.version))!==1 || unique(rows.map(r=>r.driver))!==1) return 'browser version or driver differs';
  if(rows.some(r=>(r.channel ?? r.target)==='electron-native') && unique(rows.map(r=>r.runtimeSampleHash))!==1) return 'packaged runtime sample differs';
  return experimentIssue(rows,allowRoutingDifference);
}

function pairsAt(rows, arms, allowRoutingDifference) {
  const points=new Map();
  for(const row of rows) {
    const id=key([row.secs ?? null,row.trial ?? null]);
    if(!points.has(id)) points.set(id,[]);
    points.get(id).push(row);
  }
  return [...points.values()].map(sample=>({seconds:sample[0].secs ?? null,trial:sample[0].trial ?? null,
    rows:sample, issue:pairIssue(sample,arms,allowRoutingDifference)}));
}

function counts(rows) {
  const result={total:rows.length,clean:0,startupClean:0,incomplete:0,invalid:0,dirty:0};
  for(const row of rows) {
    result[status(row)]++;
    if(classification(row,'cleanFromStart')==='clean') result.startupClean++;
  }
  return result;
}

function repeatedAtOneDuration(observations) {
  const durations=new Map();
  for(const entry of observations) durations.set(entry.seconds,(durations.get(entry.seconds) ?? 0)+1);
  return [...durations.values()].some(count=>count>=3);
}

function point(group, N, arms, globalIssues, allowRoutingDifference) {
  const rows=group.rows.filter(r=>r.N===N), pairs=pairsAt(rows,arms,allowRoutingDifference);
  const issues=[...globalIssues];
  const validLayouts=rows.filter(r=>matchingIssues(r).length===0);
  if(unique(validLayouts.map(r=>r.layoutHash))>1 || unique(validLayouts.map(r=>r.built.tracks))>1)
    issues.push('layout hash or track count changed across trials at this point');
  const matched=pairs.filter(p=>!p.issue);
  const byArm={};
  for(const arm of arms) {
    const armRows=rows.filter(r=>r.arm===arm), evidence=counts(armRows);
    const usable=matched.filter(p=>p.rows.every(r=>!['invalid','incomplete'].includes(status(r))));
    const matches=usable.map(p=>({seconds:p.seconds,trial:p.trial,status:status(p.rows.find(r=>r.arm===arm)),
      startup:classification(p.rows.find(r=>r.arm===arm),'cleanFromStart')}));
    const clean=matches.filter(m=>m.status==='clean'), dirty=matches.filter(m=>m.status==='dirty');
    // Every recorded outcome matters, even a failed or unmatched broad-sweep trial.
    const allClean=armRows.length>0 && armRows.every(r=>status(r)==='clean') && pairs.every(p=>!p.issue);
    byArm[arm]={...evidence,matched:matches.length,matchedClean:clean.length,matchedDirty:dirty.length,
      confirmedClean:issues.length===0 && allClean && repeatedAtOneDuration(clean), repeatedlyDirty:issues.length===0 && repeatedAtOneDuration(dirty),
      observations:matches};
  }
  return {N,issues,unmatched:pairs.filter(p=>p.issue).map(p=>({seconds:p.seconds,trial:p.trial,reason:p.issue})),arms:byArm};
}

function untestedRanges(points, low, high) {
  if(low===null || high===undefined) return [];
  const tested=new Set(points.map(p=>p.N));
  const ranges=[];
  let first=null;
  for(let n=low+1;n<high;n++) {
    if(!tested.has(n) && first===null) first=n;
    if(tested.has(n) && first!==null) { ranges.push([first,n-1]); first=null; }
  }
  if(first!==null) ranges.push([first,high-1]);
  return ranges;
}

function describeArm(arm, points) {
  const qualified=points.filter(p=>p.arms[arm]?.confirmedClean);
  const highest=qualified.at(-1)?.N ?? null;
  const next=highest===null ? undefined : points.find(p=>p.N>highest && p.arms[arm]?.repeatedlyDirty);
  const mixed=points.filter(p=>p.arms[arm]?.clean && (p.arms[arm]?.dirty || p.arms[arm]?.invalid || p.arms[arm]?.incomplete)).map(p=>p.N);
  const nonmonotone=points.filter(p=>p.arms[arm]?.dirty && qualified.some(q=>q.N>p.N)).map(p=>p.N);
  const gaps=highest===null ? [] : points.filter(p=>p.N>highest && (!next || p.N<next.N)).map(p=>p.N);
  const durations=[...new Set(points.flatMap(p=>p.arms[arm]?.observations.map(o=>o.seconds) ?? []))].sort((a,b)=>a-b);
  return {arm,highestTestedClean:highest,firstHigherRepeatedDirty:next?.N ?? null,mixed,nonmonotone,gaps,untestedRanges:untestedRanges(points,highest,next?.N),durations,
    uncertainty:highest===null ? 'No point has three clean matched trials without contrary or incomplete outcomes.'
      : next ? 'Tested bracket only; untested counts and run duration limit the inference.'
        : 'No higher point has three matched dirty observations; the upper boundary is unknown.'};
}

/** Summarize all outcomes. Matches require one row per arm at the same N, duration and trial. */
export function summarizeCapacity(rows, {allowRoutingDifference=false}={}) {
  assertNonOverlapping(rows);
  return groupRows(rows).map(group=>{
    const arms=[...new Set(group.rows.map(r=>r.arm).filter(x=>typeof x==='string' && x))].sort();
    const issues=identityIssues(group,arms);
    const malformed=group.rows.filter(r=>!Number.isInteger(r.N) || r.N<16 || r.N>128 || !arms.includes(r.arm)).length;
    if(malformed) issues.push(`${malformed} row(s) lack a valid arm or module count`);
    const counts=[...new Set(group.rows.map(r=>r.N).filter(n=>Number.isInteger(n) && n>=16 && n<=128))].sort((a,b)=>a-b);
    const points=counts.map(N=>point(group,N,arms,issues,allowRoutingDifference));
    const experiments=Object.fromEntries(arms.map(arm=>[arm,[...new Map(group.rows.filter(r=>r.arm===arm)
      .map(r=>[key(experimentFlags(r)),experimentFlags(r)])).values()]]));
    return {scenario:group.scenario,comparison:allowRoutingDifference ? 'routing experiment' : 'same configuration',experiments,issues,points,arms:arms.map(arm=>describeArm(arm,points))};
  });
}

export function renderCapacity(groups) {
  const lines=['Capacity evidence: clean/startup-clean/incomplete/invalid/dirty are row counts; matched counts require both arms.',
    'A tested clean point needs at least three matched clean trials at one duration for that arm, with no dirty, invalid, incomplete or unmatched rows at that point.',
    'A repeatedly dirty point needs three matched dirty trials at one duration. Different durations are retained and displayed; no maximum or sustainability is inferred.'];
  for(const group of groups) {
    lines.push('',`Scenario: ${JSON.stringify(group.scenario)}; ${group.comparison}`);
    for(const [arm,flags] of Object.entries(group.experiments)) lines.push(`  ${arm} experiment flags: ${JSON.stringify(flags)}`);
    for(const issue of group.issues) lines.push(`  Issue: ${issue}`);
    for(const point of group.points) {
      for(const [arm,e] of Object.entries(point.arms)) lines.push(`  N=${point.N} ${arm}: clean=${e.clean}, startup-clean=${e.startupClean}, incomplete=${e.incomplete}, invalid=${e.invalid}, dirty=${e.dirty}, matched=${e.matched}, matched-clean=${e.matchedClean}, matched-dirty=${e.matchedDirty}`);
      for(const item of point.unmatched) lines.push(`    unmatched ${item.seconds}s trial ${item.trial}: ${item.reason}`);
      for(const issue of point.issues.filter(x=>!group.issues.includes(x))) lines.push(`    issue: ${issue}`);
    }
    for(const arm of group.arms) lines.push(`  ${arm.arm}: highest tested clean=${arm.highestTestedClean ?? 'unknown'}, first higher repeatedly dirty=${arm.firstHigherRepeatedDirty ?? 'unknown'}; mixed=${JSON.stringify(arm.mixed)}, nonmonotone=${JSON.stringify(arm.nonmonotone)}, intervening tested points=${JSON.stringify(arm.gaps)}, untested ranges=${JSON.stringify(arm.untestedRanges)}, durations=${JSON.stringify(arm.durations)}. ${arm.uncertainty}`);
  }
  return lines.join('\n')+'\n';
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const args=process.argv.slice(2), json=args.includes('--json'), allowRoutingDifference=args.includes('--allow-routing-difference');
    const files=args.filter(arg=>arg!=='--json' && arg!=='--allow-routing-difference');
    if(!files.length || files.some(arg=>arg.startsWith('--'))) throw Error('Usage: node tests/bench/sweep/capacity.mjs [--json] [--allow-routing-difference] FILE.jsonl [FILE.jsonl ...]');
    const result=summarizeCapacity(readInputs(files),{allowRoutingDifference});
    process.stdout.write(json ? JSON.stringify(result,null,2)+'\n' : renderCapacity(result));
  } catch(error) { console.error(String(error)); process.exitCode=1; }
}
