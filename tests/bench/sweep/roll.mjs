// Frozen transport isolates editor costs. workload.mjs measures concurrent playback.
import { strict as assert } from 'node:assert';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { launch, ready } from './lib.mjs';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { measureTimeline } from './timeline.mjs';
import { measureGroove } from './groove.mjs';
import { measureTracker } from './tracker.mjs';
import { measureRecord } from './record.mjs';

async function measure() {
  const s = window.__wubl, frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  if (s.playing) s.togglePlay();
  s.createClip(0, 1, 32);
  s.setClipNotes(0, 1, () => Array.from({length:2048}, (_,i) => ({
    tick:Math.floor(i/4)*240, dur:220, pitch:52 + (i%4)*4 + Math.floor(i/64)%5, vel:.75,
  })));
  s.select({track:0,scene:1});
  s.setLayout(l => ({...l,bottom:{...l.bottom,open:true,view:'roll'}}));
  await frame();
  await frame();
  const select = document.querySelector('[aria-label="Clip page"]');
  if (!select || !document.querySelector('.roll')?.offsetWidth) throw Error('Piano roll not visible');
  const times = [], counts = [];
  for (let i=0;i<36;i++) {
    await frame();
    const page = (i+1) % select.options.length;
    const start = performance.now();
    select.value = String(page);
    select.dispatchEvent(new Event('change',{bubbles:true}));
    await Promise.resolve();
    await Promise.resolve();
    void document.body.offsetWidth;
    const elapsed = performance.now() - start;
    if (Number(select.value)!==page) throw Error('Roll selection did not advance');
    if (i>=4) {
      times.push(elapsed);
      counts.push(document.querySelectorAll('.roll .rc.on').length);
    }
  }
  return {notes:s.selectedClip.notes.length,pages:select.options.length,times,counts};
}

const paths = [process.argv[2],process.argv[3]].map(x=>resolve(x));
const editor = process.env.EDITOR_VIEW ?? 'roll';
const views = {roll:measure, timeline:measureTimeline, groove:measureGroove, tracker:measureTracker, record:measureRecord};
assert.ok(Object.hasOwn(views,editor));
const trials = Number(process.env.TRIALS ?? 3);
assert.ok(Number.isInteger(trials) && trials>0);
for (let trial=1;trial<=trials;trial++) {
  let reference;
  for (const index of trial%2 ? [0,1] : [1,0]) {
    const dist = paths[index], artifact = artifacts(dist);
    const session = await launch({dist,channel:process.env.CHANNEL});
    try {
      await ready(session.page,16);
      if (editor === 'record' && process.env.EDITOR_DPR) {
        const cdp = await session.page.context().newCDPSession(session.page);
        await cdp.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:Number(process.env.EDITOR_DPR),mobile:false});
      }
      const row = await session.page.evaluate(views[editor]);
      assert.equal(row.times.length,32);
      if (editor !== 'record') assert.ok(row.counts.every(n=>n>0));
      if (editor === 'record') assert.ok(row.moving.length===32 && row.captures.length===10);
      else if (editor === 'roll') assert.ok(row.notes===2048 && row.pages>=2);
      else if (editor === 'timeline') assert.ok(row.regions>=512 && row.updates===32);
      else assert.ok(row.tracks===64 && row.cells>=128 && row.updates===32);
      assert.deepEqual(session.errors,[]);
      verifyArtifacts(artifact,dist);
      if (editor === 'record') {
        assert.equal(row.edges.interior,0,'Residual playhead inside the recording');
        if (index || Number.isInteger(row.dpr)) assert.equal(row.edges.changed,0,'Residual playhead at the edge');
        if (process.env.EDITOR_DPR) assert.equal(row.dpr,Number(process.env.EDITOR_DPR));
      }
      const { times, moving, edges, ...proof } = { ...row, version:session.version };
      if (edges) proof.edgeSize = [edges.width,edges.height];
      if (reference) assert.deepEqual(proof,reference);
      reference = proof;
      const sorted = times.slice().sort((a,b)=>a-b);
      const stats = {p50:sorted[15],p95:sorted[30]};
      if (moving) {
        const m = moving.slice().sort((a,b)=>a-b);
        stats.movingP50=m[15]; stats.movingP95=m[30];
      }
      const result = {...row,...stats,editor,channel:process.env.CHANNEL ?? 'headless-shell',trial,arm:index?'feature':'baseline',version:session.version,buildHash:artifact.buildHash};
      if (process.env.OUT) appendFileSync(process.env.OUT,JSON.stringify(result)+'\n');
      console.log(trial,result.arm,stats);
    } finally { await session.close(); }
  }
}
