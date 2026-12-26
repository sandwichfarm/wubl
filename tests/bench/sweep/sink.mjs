// Match a real poly → fx-saturate chain across standard and sink-worker routing.
// Usage: TARGET=desktop|web MODE=control|sink TRIALS=3 node tests/bench/sweep/sink.mjs
import { RINGS } from '../../../packages/engine/src/mix.ts';
import { installProbe, prepareStartupProbe } from './probe.mjs';
import { armReplacement } from './project-change.mjs';
import { awaitOpenCounters, openCounters, validClockProof, installClockProof, droppedOutput } from './clock-proof.mjs';
import { legacyPrototype } from './production-config.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { layoutProof } from '../standalone/chains.mjs';
import { watchSession } from './session-status.mjs';
import { launch, ready, OUT_DIR } from './lib.mjs';
import { installNativeTiming, nativeTimingStatus } from './native-timing.mjs';
import { recover, recoverKey } from './sink-recovery.mjs';
import { installNoteProbe, validInputResults } from './sink-note.mjs';
import { createInputTap } from './sink-output.mjs';
import { closePlayback, markedExport, observePlayback } from './workload-observation.mjs';
import { launchBenchmark as desktop, exportScene } from '../../../apps/desktop/test/session.mjs';

// A filter has zero declared delay. Shaped Saturate would need Studio's dry history.
const variant = process.env.SLOT;
if (variant !== undefined && !['stereo','mid','side','dry'].includes(variant)) throw Error('Unsupported SLOT');
if (legacyPrototype(process.env)) throw Error('Prototype DSP settings are unsupported in production benchmarks');
const target = process.env.TARGET ?? 'web';
const horizon = process.env.HORIZON ?? 'lock';
assert.ok(['lock','adaptive'].includes(horizon));
const lock = horizon === 'lock' ? 40 : null;
const warmup = Number(process.env.WARMUP_MS ?? (lock === null ? 14000 : 800));
assert.ok(Number.isInteger(warmup) && warmup >= 500 && warmup <= 60000);
const mode = process.env.MODE ?? 'control';
const fault = process.env.FAULT ?? 'held';
assert.ok(fault==='held' || mode==='sink' && ['on','off'].includes(fault),'FAULT must be held or a sink key transition');
const trials = Number(process.env.TRIALS ?? 1);
const notes = Number(process.env.PROBES ?? 12);
const standalone = process.env.FLOW_MATRIX === '1';
const maxGapMs = Number(process.env.RECOVERY_MAX_GAP_MS ?? 250);
assert.notEqual(process.env.WUBL_BENCH_HARDWARE,'1','Hardware output is prohibited');
assert.ok(Number.isFinite(maxGapMs) && maxGapMs>=0 && maxGapMs<=2000,'Invalid recovery gap limit');
const query = mode === 'sink' ? '?sink=worker' : '';
const out = resolve(process.env.OUT ?? OUT_DIR + '/sink.jsonl');
assert.ok(['web', 'desktop'].includes(target) && ['control','sink'].includes(mode));
assert.ok(Number.isInteger(trials) && trials > 0 && Number.isInteger(notes) && notes > 0);
mkdirSync(dirname(out), {recursive:true});

async function setup(page, row, observation) {
  const replace = process.env.REPLACE_PENDING === '1';
  if (replace) await page.evaluate(armReplacement);
  await page.evaluate(async ({ variant, pin }) => {
    const s = window.__wubl, p = s.project;
    const select = kind => pin ? { pin:s.builtinPin(kind, 'iframe') } : {};
    if (window.__awaitReplacementBlock) await window.__awaitReplacementBlock();
    s.replaceProject({
      ...p, bpm: 120, masterVolume: -36, masterEffects: [], returns: [], arrangement: undefined,
      tracks: [{ ...p.tracks[0], id: 'ref', name: 'REFERENCE', slots: p.tracks[0].slots.map(() => null),
        volume: 0, pan: 0, mute: false, solo: false, sends: [],
        instrument: { id: 'ref-poly', kind: 'poly', params: { atk: 1, rel: 10, noise: 0 }, ...select('poly') },
        effects: [variant
          ? { id:'ref-fx', kind:'fx-filter', params:{ drive:24, cutoff:960, mix:100 }, mix:variant==='dry' ? 0 : .6,
              ms:['mid','side'].includes(variant) ? variant : undefined }
          : { id:'ref-fx', kind:'fx-saturate', params:{ drive:8, mix:75 }, ...select('fx-saturate') }],
      }],
    });
    s.track = 0;
    s.createClip(0, 1, 1);
    s.setClipNotes(0, 1, () => [48,55,60,63].map((pitch,i) => ({ tick: i * 120, dur: 1440, pitch, vel: 0.8 })));
  }, { variant:row.variant, pin:standalone && ['D','I'].includes(row.arm) });
  await ready(page, 2);
  await observation?.admitted();
  if (standalone) Object.assign(row, await layoutProof(page, { arm:row.arm, fixture:'input', count:2 }));
  await awaitOpenCounters(page);
  await page.evaluate(installNoteProbe);
  await page.evaluate(installClockProof,lock);
  await page.evaluate(prepareStartupProbe);
  await page.evaluate(async () => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    await new Promise(resolve=>setTimeout(resolve,100));
  });
  await observation?.play();
  const started=await page.evaluate(() => {
    const s = window.__wubl, st = s.studio;
    window.__watchPlaybackStart();
    window.__clockProof.mark('startup');
    window.__wublNativeTiming?.begin();
    const counts={xruns:st.xruns,lost:st.lostBlocks};
    globalThis.__flowGraph?.press();
    s.togglePlay();
    return counts;
  });
  await page.waitForTimeout(warmup);
  if (replace) {
    row.replacement = await page.evaluate(() => window.__finishReplacement());
    assert.ok(row.replacement.pending > 0, 'No outstanding measurement at project change');
  }
  await page.evaluate(installProbe,RINGS);
  return page.evaluate(started=>{
    const st=window.__wubl.studio;
    window.__clockProof.mark('steady');
    window.__wublNativeTiming?.steady();
    return {xruns:st.xruns-started.xruns,lost:st.lostBlocks-started.lost,skipped:window.__wublProbe.startupSkipped};
  },started);
}

async function finishProbe(page) {
  return page.evaluate(async ()=>{
    window.__wublProbe.pause();
    window.__clockProof.mark('drain');
    await new Promise(resolve=>setTimeout(resolve,250));
    const blocks=window.__wublProbe.finish();
    return {blocks,clockProof:window.__clockProof.finish()};
  });
}

async function probe(page) {
  return page.evaluate(async count => {
    const s = window.__wubl, st = s.studio;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const x0 = st.xruns, l0 = st.lostBlocks;
    const routes = st.routingDiagnostics;
    const sessions = [...st.devices.values()];
    const before = sessions.map(d => d.blocks);
    const results = [], sampleNegativeZero = [];
    let sample, peak = 0;
    function outputStamp() {
      if (st.audio.native) return null;
      const {performanceTime,contextTime} = st.ctx.getOutputTimestamp?.() ?? {};
      return {running:st.ctx.state === 'running', sampleRate:st.ctx.sampleRate,
        contextNow:st.ctx.currentTime, performanceTime,contextTime};
    }
    function noteClock(at) {
      const lastClock = st.audio.native ? st.audio.last : null;
      const clockAgeMs = st.audio.native ? at - lastClock : 0;
      const bufferMs = st.audio.native ? 1000 * st.audio.diagnostics.buffer / (st.output?.rate || 48000) : 0;
      const frame = st.audio.native ? st.audibleFrame + 48 * (clockAgeMs - bufferMs) : st.ctx.currentTime * 48000;
      return {frame,clockAgeMs,bufferMs,delay:st.audio.latency * 1000,timestamp:outputStamp()};
    }
    function outputLatency({onset,frame,delay,timestamp,at}) {
      if (onset === null) return {engineMs:null,outputMs:null};
      const engineMs = (onset - frame)/48;
      const outputMs = st.audio.native ? engineMs + delay : !timestamp?.performanceTime ? null
        : (onset - timestamp.contextTime * 48000)/48 + timestamp.performanceTime - at;
      return {engineMs,outputMs};
    }
    async function captureProbe(i) {
      // The tap is after the reference instrument and effect, before master attenuation.
      const capture = st.listen(0.30, 0);
      await wait(60 + (i * 7) % 29);
      const at = performance.now();
      // Native clocks carry the END frame of the submitted buffer. CPAL timestamps its beginning.
      // Anchor to the beginning before interpolating, retaining the raw clock and delay for review.
      const {frame,clockAgeMs,bufferMs,delay,timestamp} = noteClock(at);
      const lock = st.horizonLock, horizon = lock ?? st.horizonMs, leadFrames = st.leadFrames;
      const nativeDelay = window.__clockProof.nativeDelay();
      const pressFrame=st.scheduler.frontier;
      s.noteOn(60, 0.85);
      await wait(80);
      const releaseAt = performance.now(), releaseHorizon = st.horizonLock ?? st.horizonMs;
      const releaseFrame=st.scheduler.frontier;
      s.noteOff(60);
      const releaseClock = st.audio.native ? st.audio.last : null, releaseTimestamp = outputStamp();
      const signal = await capture;
      const note=window.__sinkNote.measure(signal,pressFrame,releaseFrame,14400);
      const onset=note.onset;
      const j=onset===null ? -1 : (onset-signal.frame)*2;
      const {engineMs,outputMs} = outputLatency({onset,frame,delay,timestamp,at});
      // Exercise UI-originated controls on the live path without changing the first parity sample.
      if (i === 0) { s.setParam('ref-poly','cutoff',1300); s.setParam('ref-fx','drive',12); }
      return { result:{engineMs,outputMs,delay,onset,frame,clockAgeMs,bufferMs,horizon,lock,leadFrames,note,
        timestamp,at,nativeDelay,releaseAt,releaseHorizon,releaseClock,releaseTimestamp}, pcm:signal.pcm, j };
    }
    for (let i = 0; i < count; i++) {
      const current = await captureProbe(i);
      results.push(current.result);
      if (current.j >= 0 && !sample) {
        sample = Array.from(current.pcm.subarray(current.j,current.j+2048));
        sample.forEach((v,j) => { if (Object.is(v,-0)) sampleNegativeZero.push(j); });
      }
      peak = Math.max(peak,current.result.note.peak);
    }
    const route = st.routingDiagnostics;
    if (route) for (const k of ['sinkBlocks','directBlocks','sinkErrors']) route[k] -= routes[k];
    const devices = sessions.map((session,i) => ({
      kind: session.info.kind, blocks: session.blocks - before[i], status: session.info.status,
      surface: session.handle.frame.sandbox.value, id: session.info.instanceId,
      latency: session.info.hello.latency ?? 0,
    }));
    return { route, devices, performance: st.performanceReport, results, sample, sampleNegativeZero, peak, xruns: st.xruns-x0, lost: st.lostBlocks-l0, buffer: st.audio.diagnostics?.buffer,
      baseLatencyMs: st.ctx?.baseLatency == null ? null : st.ctx.baseLatency * 1000 };
  }, notes);
}

async function transition(page) {
  return page.evaluate(async () => {
    const s = window.__wubl, st = s.studio;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const peak = async () => {
      const {pcm} = await st.listen(.26,0);
      let max = 0;
      for (const x of pcm) max = Math.max(max, Math.abs(x));
      return max;
    };
    const effect = st.devices.get('ref-fx'), instrument = st.devices.get('ref-poly');
    const before = st.routingDiagnostics, xruns = st.xruns, lost = st.lostBlocks;
    s.noteOn(62,.8);
    await wait(120);
    st.scheduler.live(0,{kind:'data',data:{action:'expression',note:62,bend:1.75,pressure:.4,slide:.3}});
    await wait(100);
    s.toggleBypass('ref-fx');
    s.setParam('ref-fx','drive',6);
    await wait(175);
    const bypass = effect.blocks;
    const dryPeak = await peak();
    const bypassBlocks = effect.blocks - bypass;
    s.toggleBypass('ref-fx');
    await wait(200);
    const restored = effect.blocks;
    const wetPeak = await peak();
    s.noteOff(62);
    s.setParam('ref-fx','drive',12);
    await wait(225);
    const tailPeak = await peak();
    const after = st.routingDiagnostics;
    return { dryPeak, wetPeak, tailPeak, bypassBlocks, restoredBlocks:effect.blocks - restored,
      mounts:instrument === st.devices.get('ref-poly') && effect === st.devices.get('ref-fx'),
      xruns:st.xruns - xruns, lost:st.lostBlocks - lost,
      sinkErrors:after && before ? after.sinkErrors - before.sinkErrors : null,
      streaming:[...st.devices.values()].every(s => s.info.status==='streaming') };
  });
}

function deadline(promise,ms) {
  let timer;
  return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Failure evidence timed out')),ms);})])
    .finally(()=>clearTimeout(timer));
}
async function failureEvidence(page) {
  return deadline(page.evaluate(()=>{
    const st=window.__wubl?.studio;
    return {xruns:st?.xruns ?? null,lost:st?.lostBlocks ?? null,frame:st?.audibleFrame ?? null,
      route:st?.routingDiagnostics ?? null,native:st?.audio?.diagnostics ?? null,
      nativeTiming:window.__wublNativeTiming?.finish() ?? null};
  }),1500);
}

for (let trial = 1; trial <= trials; trial++) {
  let session, sessionStatus, observation;
  const tap = standalone ? createInputTap() : null;
  const row = { variant, target, channel:target === 'desktop' ? 'electron-native' : process.env.CHANNEL ?? 'headless-shell',
    mode, fault, horizon, warmup, arm:process.env.ARM ?? mode, trial:Number(process.env.TRIAL_START ?? 1)+trial-1, at:new Date().toISOString(), ...artifacts(process.env.DIST) };
  try {
    if (target === 'desktop') {
      assert.ok(row.helperHash && row.buildHash && row.buildHash === row.nativeBuildHash, 'A packaged helper and a matching studio DIST are required');
      process.env.WUBL_SINK_WORKER = mode === 'sink' ? '1' : '0';
      session = await desktop('desktop');
      row.channel = 'electron-native';
    } else session = await launch({ dist:process.env.DIST, channel:process.env.CHANNEL, query });
    const { page, version, errors } = session;
    sessionStatus = watchSession(session);
    row.errors = errors;
    row.version = version;
    row.driver = session.info?.driver ?? 'muted-web';
    if (target === 'desktop') await page.evaluate(installNativeTiming);
    await ready(page, 16);
    if (standalone) observation = await observePlayback(session, {
      fixture:'input', arm:row.arm, count:2, seconds:24, workerMode:process.env.FLOW_WORKER_MODE,
      captureFrames:26*48000, onQuantum:tap.onQuantum,
    });
    row.startup = await setup(page,row,observation);
    await observation?.steadyStart();
    Object.assign(row, await probe(page));
    tap?.begin(row.results);
    await observation?.steadyEnd();
    Object.assign(row, await finishProbe(page));
    await observation?.drain();
    const {blocks,clockProof}=row;
    assert.ok(openCounters(clockProof,'startup','steady','drain'),'Mixer quiet window overlapped live playback');
    assert.ok(validClockProof(clockProof,target==='desktop',lock),'Live mixer target did not match the requested horizon');
    assert.ok(!droppedOutput(clockProof,'startup','steady','drain'),'Output interruption during the live probe');
    assert.ok(blocks.expectedReplies>0 && blocks.moduleSends===2*blocks.expectedReplies && blocks.moduleReplies===blocks.moduleSends,'Live modules did not advance');
    assert.equal(blocks.skipped+blocks.latePcmReplies+blocks.duplicateModuleReplies,0,'Missing or late live block');
    assert.ok(blocks.drain.skipped===0 && Object.values(blocks.drain).every(n=>n===0 || n===null),'Missing audio during drain');
    assert.ok(Object.values(row.startup).every(n=>n===0),'Missing audio during live setup');
    assert.ok(!row.performance?.reduced && !row.performance?.adaptiveQuality,'Adaptive quality changed the probe');
    assert.ok(row.devices.every(d=>d.blocks > 0 && d.status==='streaming' && d.surface==='allow-scripts'));
    assert.equal(row.xruns,0,'Missed audio deadline before failure injection');
    assert.equal(row.lost,0,'Lost PCM before failure injection');
    const effect = variant ? 'fx-filter' : 'fx-saturate';
    assert.equal(row.devices.find(d=>d.kind===effect)?.latency,variant ? 0 : 21);
    assert.ok(row.results.every(r=>r.onset !== null) && Number.isFinite(row.peak) && row.peak>.01, 'Missing live onset');
    assert.ok(row.results.every(r=>r.note.valid), 'Live note overlap, missing attack, short hold or audible release');
    if (mode === 'sink') assert.ok(row.route.sinkBlocks > 0 && row.route.directBlocks > 0 && !row.route.sinkErrors && !row.route.sinkWorkerFailures);
    row.transition = await transition(page);
    const handoff = row.transition;
    assert.ok(handoff.dryPeak > .01 && handoff.wetPeak > .01 && handoff.tailPeak < .001, 'Held or released key changed across bypass');
    assert.ok(handoff.mounts && handoff.streaming && handoff.bypassBlocks === 0 && handoff.restoredBlocks > 0, 'Invalid stage state at bypass');
    if (mode==='sink') assert.equal(handoff.sinkErrors,0);
    assert.equal(handoff.xruns + handoff.lost + (handoff.sinkErrors ?? 0),0,'Missed audio at handoff');
    row.recovery = fault==='held' ? await recover(page,mode,{maxGapMs}) : await recoverKey(page,fault);
    if (row.recovery && fault!=='held') {
      const r=row.recovery;
      assert.deepEqual(r.errors,[]);
      assert.ok(r.recovery?.detected && r.recovery.kind==='resumed' && r.reconciled>0 && r.delta.lost>0,'Missing transition was not accounted for');
      assert.ok(fault==='on' ? r.fault.beforePeak<.001 && r.audio.peak>.01 : r.fault.beforePeak>.01 && r.audio.peak<.001,'Interrupted key stuck or lost');
      assert.ok(fault==='on' ? r.audio.tailPeak>.01 : r.fault.beforeTailPeak>.01,'Held key ended early');
      assert.ok(r.release.releaseTailPeak<.001 && r.release.retriggerPeak>.01,'Subsequent key handling failed');
    } else if (row.recovery) {
      const r=row.recovery, held=r.continuity;
      assert.ok(!r.errors.length && r.recovery?.detected && r.recovery?.kind && r.audible && r.streaming, 'Injected fault was not detected and recovered');
      assert.ok(r.frameAdvance>=48000 && held?.complete && held.heldRecovered && held.withinLimit && held.beforePeak>.01 && held.tailPeak>.01,
        'Held note did not recover within the recorded gap limit');
      assert.ok(r.release?.releaseTailPeak<.001, 'Held note did not release after recovery');
    }
    if (row.recovery) assert.ok(row.recovery.release.retrigger.valid,'Invalid attack, hold or release on retrigger');
    if (target === 'desktop') {
      if (!row.recovery) await page.evaluate(() => window.__wublNativeTiming?.drain());
      await page.waitForTimeout(250);
      row.nativeTiming = await page.evaluate(async () => {
        await window.__wublNativeTiming.waitForDrain();
        return window.__wublNativeTiming.finish();
      });
      const phases = ['startup', 'steady', ...(row.recovery ? ['afterFault'] : []), 'drain'];
      row.nativeTimingStatus = Object.fromEntries(phases.map(name => [name, nativeTimingStatus(row.nativeTiming?.[name])]));
      assert.ok(Object.values(row.nativeTimingStatus).every(status => status === 'clean'),
        `Native callback budget evidence is dirty or incomplete: ${JSON.stringify(row.nativeTimingStatus)}`);
    } else {
      row.nativeTiming = { status:'unsupported', reason:'Browser runs have no CPAL callback meter.' };
      row.nativeTimingStatus = 'unsupported';
    }
    row.offline = [await markedExport(session,1,exportScene)];
    row.offline.push(await markedExport(session,2,exportScene));
    assert.equal(row.offline[0].sha,row.offline[1].sha);
    assert.deepEqual(errors,[]);
    verifyArtifacts(row,process.env.DIST);
    const engine = row.results.map(r=>r.engineMs).sort((a,b)=>a-b);
    console.log(target, mode, trial, 'engine ms p50',engine[Math.floor(engine.length/2)].toFixed(2), 'max',engine.at(-1).toFixed(2),
      'XRUNs',row.xruns,'lost',row.lost,'peak',row.peak.toFixed(3),'WAV',row.offline[0].sha.slice(0,10));
  } catch (e) {
    row.failed = true;
    row.session = await sessionStatus?.();
    row.error = String(e.stack ?? e);
    if (session?.page) {
      try { row.failureEvidence=await failureEvidence(session.page); }
      catch (error) { row.failureEvidence={error:String(error)}; }
    }
    process.exitCode = 1;
    console.error(target,mode,trial,row.error);
  } finally {
    await closePlayback(session,observation,row);
    try {
      tap?.finish(row);
      if (standalone) assert.ok(validInputResults(row),'Unverified live-note scheduling, PCM or WAV');
    } catch (error) {
      row.failed = true;
      row.inputError = String(error);
    }
    if (row.failed) process.exitCode = 1;
    appendFileSync(out,JSON.stringify(row)+'\n');
  }
}
