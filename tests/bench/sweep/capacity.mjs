// Summarize non-overlapping compare.mjs JSONL files without turning isolated wins into capacity claims.
import { scopeOf } from './throttle-targets.mjs';
import { readInputs } from './read-results.mjs';
export { readInputs };
import { pathToFileURL } from 'node:url';
import { classification, matchingIssues, validTrialIdentity } from './report.mjs';

const fields = ['QUERY','WUBL_SINK_WORKER','WUBL_RUNTIME_WORKER','PROFILE','WEB_TIMING'];
const key = value => JSON.stringify(value);
const scenario = r => ({ target:r.target ?? r.channel ?? null, channel:r.channel ?? r.target ?? null,
  throttle:r.throttle ?? null, throttleScope:scopeOf(r), mode:r.mode ?? null, trackLimit:r.trackLimit ?? null, layout:r.layout ?? r.scenario ?? null });
const identity = r => [r.buildHash,r.nativeBuildHash ?? null,r.helperHash ?? null,r.desktopHostHash ?? null,
  r.hashFormat ?? null,r.version ?? null,r.driver ?? null,r.executableHash ?? null,r.runtimeSampleFormat ?? null,r.runtimeSampleHash ?? null,fields.map(name=>r.experiment?.[name] ?? '')];
const unique = values => new Set(values.map(key)).size;
function status(r, field) {
  const value=classification(r,field);
  return value==='failed' ? 'invalid' : value==='unverifiable' ? 'incomplete' : value;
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

function counts(rows, field) {
  const result={total:rows.length,clean:0,startupClean:0,incomplete:0,invalid:0,dirty:0};
  for(const row of rows) {
    result[status(row,field)]++;
    if(classification(row,'cleanFromStart')==='clean') result.startupClean++;
  }
  return result;
}

function repeatedDurations(observations) {
  const durations=new Map();
  for(const entry of observations) durations.set(entry.seconds,(durations.get(entry.seconds) ?? 0)+1);
  return [...durations.keys()].filter(seconds=>durations.get(seconds)>=3).sort((a,b)=>a-b);
}

// Check all clocks, including startup and drain. The scheduler uses 10 ms
// steps. The first step over 40 ms requests at least 2,912 lead frames.
// On the native 512-frame clock a 40 ms request rounds up to 2,560.
export function withinForty(row) {
  const p=row.clockProof, limit=p?.native ? 2560 : 2432;
  return Number.isFinite(row.horizonMax) && row.horizonMax<=40 &&
    ['startup','steady','drain'].every(k=>p?.phases?.[k]?.maxLead<=limit);
}

function point(group, N, arms, globalIssues, {allowRoutingDifference, field, within40, minSeconds}) {
  const rows=group.rows.filter(r=>r.N===N), pairs=pairsAt(rows,arms,allowRoutingDifference);
  const issues=[...globalIssues];
  const validLayouts=rows.filter(r=>matchingIssues(r).length===0);
  if(unique(validLayouts.map(r=>r.layoutHash))>1 || unique(validLayouts.map(r=>r.built.tracks))>1)
    issues.push('layout hash or track count changed across trials at this point');
  const matched=pairs.filter(p=>!p.issue);
  const byArm={};
  for(const arm of arms) {
    const armRows=rows.filter(r=>r.arm===arm), evidence=counts(armRows,field);
    const usable=matched.filter(p=>p.rows.every(r=>!['invalid','incomplete'].includes(status(r,field))));
    const matches=usable.map(p=>({seconds:p.seconds,trial:p.trial,status:status(p.rows.find(r=>r.arm===arm),field),
      startup:classification(p.rows.find(r=>r.arm===arm),'cleanFromStart')}));
    const clean=matches.filter(m=>m.status==='clean'), dirty=matches.filter(m=>m.status==='dirty');
    // Every recorded outcome matters, even a failed or unmatched broad-sweep trial.
    const allClean=armRows.length>0 && armRows.every(r=>status(r,field)==='clean') && pairs.every(p=>!p.issue);
    const outside40=armRows.filter(r=>!withinForty(r)).length;
    const eligible=allClean && (!within40 || outside40===0);
    const cleanSeconds=issues.length || !eligible ? [] : repeatedDurations(clean).filter(s=>s>=minSeconds);
    const dirtySeconds=issues.length ? [] : repeatedDurations(dirty).filter(s=>s>=minSeconds);
    byArm[arm]={...evidence,outside40,matched:matches.length,matchedClean:clean.length,matchedDirty:dirty.length,
      cleanSeconds, dirtySeconds, confirmedClean:cleanSeconds.length>0, repeatedlyDirty:dirtySeconds.length>0,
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
  const cleanSeconds=qualified.at(-1)?.arms[arm].cleanSeconds ?? [];
  const dirtySeconds=next?.arms[arm].dirtySeconds ?? [];
  const commonSeconds=cleanSeconds.filter(seconds=>dirtySeconds.includes(seconds));
  return {arm,cleanSeconds,dirtySeconds,commonSeconds,highestTestedClean:highest,firstHigherRepeatedDirty:next?.N ?? null,mixed,nonmonotone,gaps,untestedRanges:untestedRanges(points,highest,next?.N),durations,
    uncertainty:highest===null ? 'No point has three clean matched trials without contrary or incomplete outcomes.'
      : commonSeconds.length ? 'Tested bracket only. Untested counts and run duration limit the inference.'
        : next ? 'Different durations qualify the clean and dirty observations. They do not establish a common bracket.'
          : 'No higher point has three matched dirty observations. The upper boundary is unknown.'};
}

/** Summarize all outcomes. Matches require one row per arm at the same N, duration and trial. */
export function summarizeCapacity(rows, {allowRoutingDifference=false,fromStart=false,within40=false,minSeconds=0}={}) {
  if (!Number.isFinite(minSeconds) || minSeconds<0) throw Error('Invalid minimum duration');
  const field=fromStart ? 'cleanFromStart' : 'clean';
  assertNonOverlapping(rows);
  return groupRows(rows).map(group=>{
    const arms=[...new Set(group.rows.map(r=>r.arm).filter(x=>typeof x==='string' && x))].sort();
    const issues=identityIssues(group,arms);
    const malformed=group.rows.filter(r=>!validTrialIdentity(r)).length;
    if(malformed) issues.push(`${malformed} row(s) lack a valid arm, module count or trial number`);
    const counts=[...new Set(group.rows.map(r=>r.N).filter(n=>Number.isInteger(n) && n>=16 && n<=128))].sort((a,b)=>a-b);
    const points=counts.map(N=>point(group,N,arms,issues,{allowRoutingDifference,field,within40,minSeconds}));
    const experiments=Object.fromEntries(arms.map(arm=>[arm,[...new Map(group.rows.filter(r=>r.arm===arm)
      .map(r=>[key(experimentFlags(r)),experimentFlags(r)])).values()]]));
    return {scenario:group.scenario,within40,minSeconds,window:fromStart ? 'from play' : 'steady',comparison:allowRoutingDifference ? 'routing experiment' : 'same configuration',experiments,issues,points,arms:arms.map(arm=>describeArm(arm,points))};
  });
}

export function renderCapacity(groups) {
  const lines=['Capacity evidence: clean/startup-clean/incomplete/invalid/dirty are row counts; matched counts require both arms.',
    'A tested clean point needs at least three matched clean trials at one duration for that arm, with no dirty, invalid, incomplete or unmatched rows at that point.',
    'A repeatedly dirty point needs three matched dirty trials at one duration. Different durations are retained and displayed; no maximum or sustainability is inferred.'];
  for(const group of groups) {
    lines.push('',`${group.window} playback, ${group.comparison} ${JSON.stringify(group.scenario)}`);
    if(group.within40) lines.push('Clean qualification requires proof of a horizon at or below 40 ms throughout every trial.');
    if(group.minSeconds) lines.push('Required repeated duration in seconds = '+group.minSeconds);
    for(const [arm,flags] of Object.entries(group.experiments)) lines.push(`  ${arm} experiment flags: ${JSON.stringify(flags)}`);
    for(const issue of group.issues) lines.push(`  Issue: ${issue}`);
    for(const point of group.points) {
      for(const [arm,e] of Object.entries(point.arms)) lines.push(`  N=${point.N} ${arm}: clean=${e.clean}, startup-clean=${e.startupClean}, incomplete=${e.incomplete}, invalid=${e.invalid}, dirty=${e.dirty}, matched=${e.matched}, matched-clean=${e.matchedClean}, matched-dirty=${e.matchedDirty}, above-40-or-unknown=${e.outside40}`);
      for(const item of point.unmatched) lines.push(`    unmatched ${item.seconds}s trial ${item.trial}: ${item.reason}`);
      for(const issue of point.issues.filter(x=>!group.issues.includes(x))) lines.push(`    issue: ${issue}`);
    }
    for(const arm of group.arms) lines.push(`  ${arm.arm}: highest tested clean=${arm.highestTestedClean ?? 'unknown'} at ${JSON.stringify(arm.cleanSeconds)} s, first higher repeatedly dirty=${arm.firstHigherRepeatedDirty ?? 'unknown'} at ${JSON.stringify(arm.dirtySeconds)} s, mixed=${JSON.stringify(arm.mixed)}, nonmonotone=${JSON.stringify(arm.nonmonotone)}, intervening tested points=${JSON.stringify(arm.gaps)}, untested ranges=${JSON.stringify(arm.untestedRanges)}, durations=${JSON.stringify(arm.durations)}. ${arm.uncertainty}`);
  }
  return lines.join('\n')+'\n';
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const args=process.argv.slice(2), json=args.includes('--json'), allowRoutingDifference=args.includes('--allow-routing-difference');
    const fromStart=args.includes('--from-start'), within40=args.includes('--within-40');
    const duration=args.find(arg=>/^--min-seconds=\d+(\.\d+)?$/.test(arg));
    const minSeconds=duration ? Number(duration.split('=')[1]) : 0;
    const files=args.filter(arg=>!['--json','--allow-routing-difference','--from-start','--within-40',duration].includes(arg));
    if(!files.length || files.some(arg=>arg.startsWith('--'))) throw Error('Usage: node tests/bench/sweep/capacity.mjs [--json] [--from-start] [--within-40] [--min-seconds=N] [--allow-routing-difference] FILE.jsonl[.gz] ...');
    const result=summarizeCapacity(readInputs(files),{allowRoutingDifference,fromStart,within40,minSeconds});
    process.stdout.write(json ? JSON.stringify(result,null,2)+'\n' : renderCapacity(result));
  } catch(error) { console.error(String(error)); process.exitCode=1; }
}
