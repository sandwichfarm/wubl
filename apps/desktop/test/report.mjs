import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const source=process.argv[2] || 'test-results/comparison';
const output=process.argv[3] || 'test-results/report';
const modes=['baseline','web','desktop'];
// Regenerate the tables from either individual run files or the published observations.
const saved=source.endsWith('.json') ? JSON.parse(readFileSync(source,'utf8')) : null;
if(saved) assert.equal(saved.trials.length,15);
const rows=modes.map(mode=>Array.from({length:5},(_,i)=>{
  const trial=saved
    ? {build:saved.build,...saved.trials.find(t=>t.mode===mode && t.round===i)}
    : JSON.parse(readFileSync(join(source,mode+'-'+i+'.json'),'utf8'));
  assert.equal(trial.mode,mode);
  assert.equal(trial.round,i);
  assert.equal(trial.info.native,mode==='desktop');
  assert.notEqual(trial.info.driver,'simulated');
  assert.equal(trial.dense.streaming,16);
  assert.equal(trial.live.length,8);
  assert.equal(trial.exports.length,2);
  return trial;
}));
const {build}=rows[0][0];
const wav=rows[0][0].exports[0];
for(const trial of rows.flat()){
  assert.deepEqual(trial.build,build);
  assert.equal(build.web,build.desktop);
  assert.equal(trial.stress.length,6);
  assert.ok(trial.dense.peak>0.001 && trial.dense.reply.n>1700);
  for(const sample of trial.exports)assert.equal(sample.sha,wav.sha);
}
const quantile=(a,q=.5)=>a.slice().sort((x,y)=>x-y)[Math.ceil(q*a.length)-1];
const median=(values,fn)=>quantile(values.map(fn));
const sum=(values,fn)=>values.reduce((n,x)=>n+fn(x),0);
const onsets=r=>r.flatMap(t=>t.live.map(x=>x.ms)).filter(x=>x!==null);
const stress=(r,i)=>median(r,t=>t.stress[i].xruns);
const result=[];
function metric(label,fn,precision=0){
  const values=rows.map(fn);
  const format=n=>Number.isFinite(n)?Number(n).toFixed(precision):'—';
  const delta=Number((values[2]-values[1]).toFixed(precision));
  result.push('| '+label+' | '+values.map(format).join(' | ')+' | '+(delta>0?'+':'')+format(delta)+' |');
}
metric('Note to mix, median (ms)',r=>quantile(onsets(r)),2);
metric('Note to mix, p95 (ms)',r=>quantile(onsets(r),.95),2);
metric('Missed note probes out of 40',r=>40-onsets(r).length);
metric('Plan to final track, median (ms)',r=>median(r,t=>t.dense.reply.median),2);
metric('Plan to final track, p95 (ms)',r=>median(r,t=>t.dense.reply.p95),2);
metric('Plan to final track, p99 (ms)',r=>median(r,t=>t.dense.reply.p99),2);
metric('Clock margin at last reply, p5 (ms)',r=>median(r,t=>t.dense.margin.p05),2);
metric('Planning interval, p99 (ms)',r=>median(r,t=>t.dense.gaps.p99),2);
metric('Final track payload (MiB/s)',r=>median(r,t=>t.dense.bytes*1000/t.dense.elapsed/(1024*1024)),2);
metric('Unfinished blocks, 5 runs',r=>sum(r,t=>t.dense.incomplete));
metric('CPU (% of one core)',r=>median(r,t=>t.dense.cpuPct),1);
metric('Resident memory (MiB)',r=>median(r,t=>t.dense.rssMiB),1);
metric('WAV export (ms)',r=>quantile(r.flatMap(t=>t.exports.map(e=>e.ms))),0);
const table=['| Measurement | Main web | Branch web | Desktop | Desktop − branch web |','| --- | ---: | ---: | ---: | ---: |',...result].join('\n');
result.length=0;
for(const [i,t] of rows[0][0].stress.entries()){
  const label=t.lock===null?'Adaptive, 100 ms stall':t.stall?'40 ms, '+t.stall+' ms stall':t.lock+' ms, steady';
  metric(label,r=>stress(r,i));
}
const stressTable=['| Horizon and workload | Main corrected | Branch web | Desktop | Desktop − branch web |','| --- | ---: | ---: | ---: | ---: |',...result].join('\n');
const native=rows[2].map(t=>t.dense.native);
const extra={
  denseXruns:rows.map(r=>r.map(t=>t.dense.xruns)),
  frames:rows.map(r=>r.map(t=>t.dense.frames)),version:rows.map(r=>r[0].version),
  callbacks:sum(native,n=>n.calls),drops:sum(native,n=>n.dropped),late:sum(native,n=>n.late),
  p95micros:median(native,n=>n.workMicros.p95),maxMicros:Math.max(...native.map(n=>n.workMicros.max)),
  buffers:[...new Set(native.flatMap(n=>n.buffer))],driver:rows[2][0].info.driver,
  finalAdaptiveHorizon:rows.map(r=>r.map(t=>t.stress[5].horizon)),
  wav:wav.sha,bytes:wav.bytes,
};
mkdirSync(output,{recursive:true});
writeFileSync(join(output,'observations.json'),JSON.stringify({
  build,trials:rows.flat().map(({build,...rest})=>rest),
},null,2)+'\n');
writeFileSync(join(output,'tables.md'),table+'\n\n'+stressTable+'\n');
console.log(table+'\n\n'+stressTable);
console.log(JSON.stringify(extra,null,2));
