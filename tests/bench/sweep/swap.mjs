import { appendFileSync } from 'node:fs';
import { launch, ready } from './lib.mjs';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { launchBenchmark } from '../../../apps/desktop/test/session.mjs';
const {DIST:dist, WUBL_BENCH_DIR:pkg, TARGET:target, CHANNEL:channel, ARM:arm, OUT:out} = process.env;
const native = target === 'desktop';
if (!out || !dist || !arm || native && !pkg) throw Error('Set OUT, DIST, ARM and the desktop package if applicable');
const identity = artifacts(dist,native ? pkg : undefined);
if (native && identity.nativeBuildHash!==identity.buildHash) throw Error('Unexpected packaged build');
const run = native ? await launchBenchmark('desktop',{throttle:1}) : await launch({channel,dist});
const {page,close,errors}=run;
try {
  await ready(page,16);
  await page.evaluate(()=>{const s=window.__wubl; s.setMaster(-40); s.seek(56*3840); if (!s.playing) s.togglePlay();});
  await page.waitForTimeout(1000);
  for (let trial=1;trial<=3;trial++) {
    const row={...identity,channel:native?'electron-native':channel??'headless-shell',arm,trial,...await page.evaluate(swapTracks),errors};
    verifyArtifacts(identity,dist,native ? pkg : undefined);
    console.log(JSON.stringify({arm,trial,valid:row.valid,replies:row.replies,wrong:row.wrong,later:row.later}));
    appendFileSync(out,JSON.stringify(row)+'\n');
    if (!row.valid || errors.length || row.wrong || row.jobs.length !== 2 ||
        ['xruns','lost','skipped','cancelled','retired'].some(k=>row.after[k] !== row.before[k])) process.exitCode=1;
  }
} finally { await close(); }


// Reorder two real instruments after dispatch, before either reply.
// Observe the jobs the host accepts without altering their messages or PCM.
export async function swapTracks() {
  const s = window.__wubl, st = s.studio;
  const { dispatch, onBlock, nextStage } = st;
  const ids = s.project.tracks.slice(0,2).map(t=>t.instrument?.id);
  if (!ids[0] || !ids[1] || ids[0] === ids[1]) throw Error('Two adjacent instruments required');
  const members = ids.map(id=>st.devices.get(id));
  const read = () => ({xruns:st.xruns, lost:st.lostBlocks, skipped:st.skippedBlocks,
    cancelled:st.routingDiagnostics?.cancelledChains, retired:st.routingDiagnostics?.retiredMeasurements});
  const result = {before:read(), peaks:[], replies:[], jobs:[], afterMove:[], later:[0,0]};
  const initial = members.map(m=>m.blocks);
  let sender = -1, received;
  st.onBlock = function(session, msg, checked) {
    sender = members.indexOf(session);
    received = msg.t0;
    if (sender >= 0 && result.frame === msg.t0) {
      result.replies.push(sender);
      result.peaks.push(Math.max(...msg.pcm.map(Math.abs)));
    }
    if (sender >= 0 && result.frame < msg.t0) result.later[sender]++;
    try { return onBlock.call(this,session,msg,checked); } finally { sender = -1; }
  };
  st.nextStage = function(job,...args) {
    if (sender >= 0) {
      const current = typeof job === 'number' ? job : job.track;
      if (result.replies.length && result.frame === received) result.jobs.push({sender,track:current});
    }
    return nextStage.call(this,job,...args);
  };
  try {
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('No paired instrument requests')),3000);
      st.dispatch = function(plan,...args) {
        const value = dispatch.call(this,plan,...args);
        if (!plan.playing || result.frame !== undefined) return value;
        const both = [...st.jobs.values()].filter(j=>j.t0===plan.t0 && j.stage===0 && j.track<2);
        if (both.length!==2) return value;
        clearTimeout(timer);
        result.frame=plan.t0;
        st.dispatch=dispatch;
        queueMicrotask(()=>{
          try {
            s.dropTrack(0,1,false);
            result.afterMove=members.map(member=>member.info.track);
            resolve();
          } catch (e) {reject(e);}
        });
        return value;
      };
    });
    await new Promise(resolve=>setTimeout(resolve,750));
    result.after=read();
    result.credited=members.map((m,i)=>m.blocks-initial[i]);
    result.devices=st.deviceInfos().length;
    result.streaming=st.deviceInfos().filter(d=>d.status==='streaming').length;
    result.wrong=result.jobs.filter(j=>j.sender!==j.track).length;
    result.valid=result.afterMove.join()==='1,0' && [...result.replies].sort().join()==='0,1' &&
      result.later.every(n=>n>20) && result.credited.every(n=>n>20) && result.peaks.every(v=>v>0) &&
       result.devices===16 && result.streaming===result.devices;
    return result;
  } finally { Object.assign(st,{dispatch,onBlock,nextStage}); }
}
