import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { writeProcessFixture } from './process-fixtures.mjs';
import { parseNative } from './process-read.mjs';
import { readProcess } from './process-report.mjs';

function fixture(options, check) {
  const dir = mkdtempSync(join(tmpdir(),'wpr-read-'));
  try {
    const report = writeProcessFixture(dir,options);
    assert.deepEqual(readProcess(dir),report);
    check?.(dir,report);
    return report;
  } finally { rmSync(dir,{recursive:true,force:true}); }
}

const cut = (rows,name) => rows.find(x => x[0]==='s' && x[3]===name);
const atEnd = (rows,name='steady-end') => rows.find(x => x.name===name);
const sample = rows => rows.find(x => x[0]==='s' && x[1]===3e9);
const windowOf = alter => fixture({alter}).windows.steady;

test('raw replay reconciles multiple process roles, overlapping clocks and simultaneous peaks', () => {
  const {terminal,windows} = fixture({host:'desktop',durationMs:15100});
  assert.equal(terminal.ok,true);
  const x = windows.steady;
  assert.ok(x.strict && x.reconciled && x.mainQualified && x.memoryQualified);
  assert.deepEqual(Object.keys(windows),['cold','mount','startup','steady','drain','full','settled','playback']);
  assert.equal(windows.settled.wallMs,100);
  assert.equal(windows.full.wallMs,15100);
  assert.equal(x.rendererMs,11325);
  assert.equal(x.mainMs,4530);
  assert.equal(x.editorRendererMs,6795);
  assert.equal(x.otherRenderersMs,4530);
  assert.equal(x.workerCpuMs,3020);
  assert.equal(x.matchedWorkers,1);
  assert.equal(x.roleCpuMs.native,1359);
  assert.equal(x.roleMemoryMiB.gpu.rss.end,13);
  assert.equal(x.rssMiB.peak,75);
  assert.equal(x.virtualMiB.peak,150);
  assert.ok(x.physicalMiB.mean < x.rssMiB.mean);
  assert.equal(x.cpuMs,x.strictCpuMs);
});

test('launchd services stay outside wait4 and inside complete, simultaneous tree cuts', () => {
  const {terminal,windows}=fixture({});
  assert.equal(terminal.detached.found,2);
  assert.deepEqual(terminal.detached.ids,[6,7]);
  assert.equal(terminal.detached.observedMs,.3);
  assert.equal(windows.steady.roleMemoryMiB.crashpad.rss.peak,2);
  for (const alterServices of [
    rows => {rows.find(x => x[0]==='h')[4]=1;},
    rows => {rows.at(-1).detachedReleased=false;},
    rows => {sample(rows)[5].pop();},
    rows => {rows.splice(rows.findIndex(x => x[0]==='c'),1);},
  ]) assert.equal(fixture({alterServices}).windows.steady.cpuMs,null);
});

test('the 15-second editing cut requires a verified steady origin', () => {
  const alter = ({marks}) => {atEnd(marks,'steady-start').captured[0]=false;};
  const {windows} = fixture({durationMs:16000,alter});
  assert.equal(windows.settled.timingQualified,false);
  assert.equal(windows.settled.cpuMs,null);
});

test('profile controls have their own prescribed duration', () => {
  const {windows} = fixture({durationMs:34000,profile:true});
  assert.ok(windows.profile.strict && windows.profile.memoryQualified);
  assert.equal(windows.profile.wallMs,34000);
  assert.equal(windows.steady,undefined);
});

test('memory peak uses concurrent sums, covers the plateau and withholds an inaccessible measurement', () => {
  const x = windowOf(({native}) => {
    const i = native.indexOf(sample(native));
    native[i][5][0][5] += 1048576;
    native[i+1][5][1][5] += 1048576;
  });
  assert.equal(x.rssMiB.peak,63);
  assert.ok(Math.abs(x.rssMiB.mean-62-100/15000)<1e-8);
  const y = windowOf(({native}) => {sample(native)[5][1][6]=0;});
  assert.ok(y.strict && !y.memoryQualified);
  assert.equal(y.physicalMiB,null);
  const z = windowOf(({native,marks}) => {native[0].mode = marks[0].mode = 'boundary';});
  assert.ok(z.reconciled && !z.memoryQualified);
  assert.equal(z.roleMemoryMiB,null);
});

test('the 15 s denominator and the driver, CDP and marker brackets must agree independently', () => {
  for (const alter of [
    ({marks}) => { marks[0].steadyMs=15050; },
    ({marks}) => { atEnd(marks).tickSec+=.001; },
    ({marks}) => { atEnd(marks).replyNs+=26e6; },
    ({marks}) => { atEnd(marks).leadNs=25e6; },
    ({marks}) => { atEnd(marks).captured[0]=false; },
  ]) {
    const row = windowOf(alter);
    assert.equal(row.timingQualified,false);
    assert.equal(row.cpuMs,null);
  }
  const absent = windowOf(({native}) => {cut(native,'steady-end')[3]='';});
  assert.equal(absent,null);
});

test('strict attribution needs matching process identifiers, independent browser and task clocks', () => {
  const mutations = [
    ['unavailable CPU clock',({native}) => { cut(native,'steady-end')[5][0][8]=0; }],
    ['missing browser identity',({marks}) => {atEnd(marks).rows.pop();}],
    ['incomplete browser census',({marks}) => {atEnd(marks).rows[2].alias=null;}],
    ['browser root mismatch',({marks}) => {atEnd(marks).rows[0].role='gpu';}],
    ['process role changed',({marks}) => {atEnd(marks).rows[2].role='audio';}],
    ['process CPU disagreement',({marks}) => {atEnd(marks).rows[2].seconds+=1;}],
    ['native helper mismatch',({marks}) => {marks[0].host='desktop';}],
    ['PID reuse',({native}) => {native[3][2]=native[2][2];}],
    ['unobserved parent',({native}) => {sample(native)[5].shift();}],
    ['tree counter regression',({native}) => {sample(native)[5][2][1]=0;}],
    ['identity returned after exit',({native}) => {sample(native)[5].pop();}],
    ['incomplete process sample',({native}) => {sample(native)[4].push('failed');}],
    ['unstable boundary',({native}) => {cut(native,'steady-start/check')[5][0][3]=100;}],
    ['missing browser counter',({marks}) => {atEnd(marks).captured[1]=false;}],
    ['observer sampling gap',({native}) => {native.splice(native.indexOf(sample(native)),4);}],
    ['unobserved waited work',({native}) => {cut(native,'steady-end')[5][0][3]=5000;}],
    ['unmatched process event',({native}) => {native.splice(-1,0,['e',3e9,1,false,true,false]);}],
    ['unmatched child birth',({native}) => {native.splice(-1,0,['e',3e9,1,true,false,false]);}],
  ];
  for (const [reason,alter] of mutations) {
    const w=windowOf(alter);
    assert.ok(w.reasons.includes(reason),reason);
    assert.equal(w.cpuMs,null);
    assert.equal(w.strictCpuMs,null);
    assert.equal(w.roleCpuMs,null);
  }
});

test('a process total does not confer main-thread or worker attribution', () => {
  const absent = windowOf(({marks}) => { atEnd(marks).threadSec=null; });
  assert.ok(absent.reconciled && !absent.mainQualified && absent.mainMs===null);
  const ambiguous = windowOf(({marks}) => { atEnd(marks).processSec+=3; });
  assert.ok(ambiguous.reconciled && !ambiguous.mainQualified);
  const changed = windowOf(({marks}) => { atEnd(marks).workers=2; });
  assert.equal(changed.workerCpuMs,null);
  for (const change of [
    row => { row[4][1][1]=99; },
    row => { row[4].pop(); },
    row => { row[5].push(2); },
    row => { row[1]='missing'; },
  ]) {
    const result = windowOf(({native}) => change(native.find(x => x[0]==='t' && x[1]==='steady-end')));
    assert.ok(result.strict && result.mainQualified);
    assert.equal(result.observedThreadsMs,null);
  }
});

test('lifetime receipt failures invalidate aggregate and role estimates', () => {
  for (const alter of [
    ({native}) => native.pop(),
    ({native}) => { native.at(-1).status=1; },
    ({native}) => { native.at(-1).wait4Us=[0,0]; },
    ({native}) => { native.at(-1).wait4Us=native.at(-1).childrenUs=[1,1]; },
    ({native}) => native.splice(-2,1),
    ({marks}) => { marks.at(-1).linked=false; },
    ({marks}) => marks.pop(),
  ]) {
    const {terminal,windows} = fixture({alter});
    assert.equal(terminal.ok,false);
    assert.ok(windows.steady.reasons.includes('unqualified terminal receipt'));
    assert.equal(windows.steady.cpuMs,null);
  }
});

function retire({native,marks}, rolled=60000000) {
  native.splice(native.indexOf(sample(native)),0,['e',3e9,5,false,true,false]);
  for (const item of native) {
    if (item[0]!=='s' || item[1]<3e9) continue;
    item[5].pop();
    item[5][0][3]=rolled;
  }
  for (const item of marks) {
    if (item.requestNs>3e9) item.rows.pop();
  }
}

test('retirement transfers accrued CPU to the parent once, withholding role and memory estimates', () => {
  const row=windowOf(retire);
  assert.ok(row.reconciled && !row.strict && !row.memoryQualified);
  assert.equal(row.strictCpuMs,null);
  assert.equal(row.cpuMs,13445);
  assert.equal(row.roleCpuMs,null);
  assert.deepEqual(row.evidence.exits,[5]);
  assert.ok(windowOf(x => retire(x,0)).reasons.includes('missing child roll-up'));
});

function birth({native,marks}, start=2950) {
  const index = native.indexOf(sample(native));
  native.splice(index,0,['e',3e9,1,true,false,false]);
  native.splice(6,0,['i',6,6,start*1e6,1,false]);
  for (const row of native) {
    if (row[0]!=='s' || row[1]<3e9) continue;
    row[5].push([6,100000,50000,0,0,16384,16384,32768,150000]);
  }
  for (const mark of marks) {
    if (mark.requestNs>3e9) mark.rows.push({alias:6,role:'other',seconds:.00015});
  }
  native.splice(-1,0,['e',17600e6,6,false,true,false]);
}

test('new child CPU starts from birth only with a matched fork event', () => {
  const row = windowOf(birth);
  assert.ok(row.reconciled && !row.strict && !row.memoryQualified);
  assert.equal(row.cpuMs,13725.15);
  assert.deepEqual(row.evidence.joins,[6]);
  assert.ok(windowOf(x => birth(x,1900)).reasons.includes('preexisting or ambiguous join'));
});

test('delta rows are strictly lossless and reports are bound to their raw measurements', () => {
  const baseline = fixture().windows.steady;
  const delta = windowOf(({native}) => {
    const current = sample(native), i = native.indexOf(current);
    const previous = native[i-1][5];
    const d = current[5].flatMap(([, ...row],j) => row.map((v,k) => v-previous[j][k+1]));
    native[i]=['d',current[1],current[2],d];
  });
  assert.deepEqual(delta,baseline);
  fixture({},(dir,report) => {
    appendFileSync(join(dir,'process/native.jsonl'),'\n');
    assert.throws(() => readProcess(dir));
    report.windows.steady.cpuMs=100;
    writeFileSync(join(dir,'process.json'),JSON.stringify(report));
    assert.throws(() => readProcess(dir));
  });
  const start = {type:'launch',timebase:[1,1],mode:'full',periodNs:50e6};
  const data = parseNative([start,['i',1,1,1,0,false],['n',1]]);
  assert.equal(data.identities.get(1).native,true);
  assert.throws(() => parseNative([start,{type:'terminal'},['e',1,1,true,false,false]]));
  assert.throws(() => parseNative([start,['d',10,1,[]]]));
  assert.throws(() => parseNative([start,['i',1,1,1,0,false],['t','mark',1,1,[[1,1,'main',-1]],[]]]));
  assert.throws(() => parseNative([start,['unknown']]));
});

test('CDP is the primary clock, backed by an independent renderer thread census', () => {
  const thread = rows => rows.find(x => x[0]==='t' && x[1]==='steady-end');
  const current = fixture({});
  assert.equal(current.version,2);
  assert.equal(current.windows.steady.evidence.mainClock.status,'matched');
  const changed = windowOf(({native}) => {thread(native)[4][0][1]=4;});
  assert.equal(changed.mainQualified,false);
  assert.equal(changed.evidence.mainClock.status,'discontinuous');
  const duplicate = windowOf(({native}) => {thread(native)[4].push([2,4,'main',300]);});
  assert.equal(duplicate.mainQualified,false);
  const moved = fixture({host:'desktop',alter:({marks}) => {
    atEnd(marks).rows[1].editor=false;
    atEnd(marks).rows[2].editor=true;
  }});
  assert.equal(moved.windows.steady.evidence.mainClock.status,'editor changed');
  const disagreement = windowOf(({native}) => {thread(native)[4][0][3]+=10e6;});
  assert.ok(disagreement.strict && !disagreement.mainQualified);
  assert.equal(disagreement.evidence.mainClock.status,'disagrees');
  const missing = windowOf(({native}) => {thread(native)[5].push(2);});
  assert.equal(missing.mainQualified,true);
  assert.equal(missing.evidence.mainClock.status,'missing');
  assert.ok(missing.limits.includes('Darwin editor clock unavailable'));
  const historical = fixture({alter:({marks}) => {delete marks[0].nativeCheck;}});
  assert.equal(historical.version,1);
  assert.equal(historical.windows.steady.evidence.mainClock,undefined);
});

test('similar renderer CPU deltas need both absolute ProcessTime edges and one independent main thread', () => {
  const close = fixture({rates:[80,450,449,65,20]}).windows.steady;
  assert.ok(close.mainQualified && close.evidence.mainClock.disambiguated);
  const tie = fixture({rates:[80,450,450,65,20],alter:({native}) => {
    for (const row of native) if (row[0]==='t') row[4].push([3,3,'main',row[4][0][3]]);
  }}).windows.steady;
  assert.ok(!tie.mainQualified && tie.strict);
  assert.equal(tie.evidence.mainClock.status,'ambiguous');
});
