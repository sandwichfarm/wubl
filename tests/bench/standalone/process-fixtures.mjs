// Synthetic clocks, no browser. Exercise the exact same raw replay as a captured job.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeProcess } from './process-report.mjs';

const roles = ['browser','renderer','renderer','GPU','network.mojom.NetworkService','native'];
const rate = [80,450,300,65,20,90];

function timeline(duration) {
  const steady = 2000, end = steady+duration;
  const labels = [
    [50,'launch'], [500,'ready'], [1000,'admitted'], [1500,'play'], [steady,'steady-start'],
    [end,'steady-end'], [end+500,'drain-end'],
  ];
  if (duration>15000) labels.splice(5,0,[steady+15000,'settled']);
  return labels;
}

function counters(ms, rates) {
  return rates.map((r,i) => {
    const total = ms*r*1000;
    const user = Math.floor(total*.8);
    const resident = (i+10)*1048576;
    return [i+1,user,total-user,0,0,resident,resident-1024,2*resident,total];
  });
}

function samples(plan, rates) {
  const lines = [{type:'launch',timebase:[1,1],childrenUs:[0,0],periodNs:50e6,mode:'full'}];
  for (const [i] of rates.entries()) lines.push(['i',i+1,i+1,i,i?1:0,roles[i]==='native']);
  let next = 50;
  for (const [ms,name] of plan) {
    for (;next<ms-1;next+=50) lines.push(['s',next*1e6,20000,'',[],counters(next,rates)]);
    const at = ms*1e6;
    const state = counters(ms,rates);
    lines.push(['s',at-30000,20000,name+'/check',[],state.map(row => [...row])], ['s',at,20000,name,[],state]);
    const threads = [[2,1,'main',Math.round(ms*rates[1]*2000/3)],[3,2,'worker',ms*200000]];
    lines.push(['t',name,at+20000,30000,threads,[]]);
    next = ms+50;
  }
  const elapsed = plan.at(-1)[0]+100;
  const terminal = rates.reduce((s,n) => s+n*elapsed,0);
  for (let i=rates.length;i>0;i--) lines.push(['e',elapsed*1e6,i,false,true,false]);
  const usage = [terminal-20000,20000];
  lines.push({type:'terminal',status:0,wait4Us:usage,childrenUs:usage,observerCpuNs:50000,
    ageNs:elapsed*1e6+50000,interrupted:false});
  return lines;
}

function records(plan, rates, settings) {
  const {host,runtime,durationMs} = settings;
  const start = {type:'session',host,nativeCheck:true,steadyMs:durationMs,mode:'full',flags:['--mute-audio']};
  const marks = plan.map(([ms,name]) => ({
    name,leadNs:0,requestNs:ms*1e6-60000,replyNs:ms*1e6+60000,pageMs:ms,frame:ms*48,
    threadSec:ms*rates[1]/1500000,processSec:ms*rates[1]/1e6,tickSec:ms/1000,
    workers:1,frames:64,captured:[true,true,true],
    rows:rates.slice(0,5).map((r,i) => ({
      alias:i+1,role:roles[i],seconds:ms*r/1e6,editor:host==='desktop' && i===1,
    })),
  }));
  return [start,...marks,{type:'close',linked:true,clean:true,runtime,flags:start.flags}];
}

function addServices(native,host) {
  const count = host==='web' ? 2 : 0;
  const index = native.findIndex(row => row[0]==='s');
  const top = native.reduce((n,row) => row[0]==='i'?Math.max(n,row[1]):n,0);
  const names = [], exits = [];
  const receipt = native.at(-1);
  const epoch = receipt.ageNs ?? 0;
  for (let id=top+1;id<=top+count;id++) {
    names.push(['i',id,id,10,0,false],['c',id]);
    exits.push(['e',epoch-1,id,false,true,false]);
    for (const row of native) {
      if (row[0]==='s') row[5].push([id,100000,50000,0,0,1048576,1048576,2097152,150000]);
      if (row[0]==='d') row[3].push(...Array(8).fill(0));
    }
  }
  native.splice(index,0,...names,['h',20,30,0,count,10,[]]);
  if (receipt.type==='terminal') {
    receipt.detachedReleased = true;
    native.splice(-1,0,...exits);
  }
}

export function writeProcessFixture(dir, {
  host='web', runtime='test', durationMs=15000, profile=false, alter, alterServices, rates=rate.slice(0,host==='desktop'?6:5),
} = {}) {
  const plan = profile ? [[50,'launch'],[500,'ready'],[1000,'admitted'],[2000,'profile-start'],
    [2000+durationMs,'profile-end']] : timeline(durationMs);
  const native = samples(plan,rates);
  const marks = records(plan,rates,{host,runtime,durationMs});
  alter?.({native,marks});
  addServices(native,host);
  alterServices?.(native);
  mkdirSync(join(dir,'process'),{recursive:true});
  for (const [name,lines] of Object.entries({native,marks})) {
    const text = lines.map(r => JSON.stringify(r)+'\n').join('');
    writeFileSync(join(dir,'process',name+'.jsonl'),text,{flag:'wx'});
  }
  return writeProcess(dir);
}
