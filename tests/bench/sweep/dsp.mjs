// Match a real poly → fx-saturate chain across frames, worker projections and synchronous DSP.
// Usage: TARGET=desktop|web MODE=frame|pool|sync TRIALS=3 node tests/bench/sweep/dsp.mjs
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { launch, ready, OUT_DIR } from './lib.mjs';
import { installNativeTiming, nativeTimingStatus } from './native-timing.mjs';
import { recover } from './dsp-recovery.mjs';
import { launchBenchmark as desktop, exportScene } from '../../../apps/desktop/test/session.mjs';

const target = process.env.TARGET ?? 'web';
const mode = process.env.MODE ?? 'frame';
const trials = Number(process.env.TRIALS ?? 1);
const notes = Number(process.env.PROBES ?? 12);
const maxGapMs = Number(process.env.RECOVERY_MAX_GAP_MS ?? 250);
assert.notEqual(process.env.WUBL_BENCH_HARDWARE,'1','Hardware output is prohibited');
assert.ok(Number.isFinite(maxGapMs) && maxGapMs>=0 && maxGapMs<=2000,'Invalid recovery gap limit');
const requestedBuffer = process.env.WUBL_DSP_BUFFER || '';
if (requestedBuffer) assert.ok(mode === 'sync' && ['128','256'].includes(requestedBuffer));
const query = '?dsp='+mode+(requestedBuffer ? '&dspBuffer='+requestedBuffer : '');
const out = resolve(process.env.OUT ?? OUT_DIR + '/dsp.jsonl');
assert.ok(['web', 'desktop'].includes(target) && ['frame','pool','sync'].includes(mode));
assert.ok(Number.isInteger(trials) && trials > 0 && Number.isInteger(notes) && notes > 0);
mkdirSync(dirname(out), {recursive:true});

async function setup(page) {
  await ready(page, 16);
  await page.evaluate(() => {
    const s = window.__wubl, p = s.project;
    s.replaceProject({
      ...p, bpm: 120, masterVolume: -36, masterEffects: [], returns: [], arrangement: undefined,
      tracks: [{ ...p.tracks[0], id: 'ref', name: 'REFERENCE', slots: p.tracks[0].slots.map(() => null),
        volume: 0, pan: 0, mute: false, solo: false, sends: [],
        instrument: { id: 'ref-poly', kind: 'poly', params: { atk: 1, rel: 10, noise: 0 } },
        effects: [{ id: 'ref-fx', kind: 'fx-saturate', params: { drive: 8, mix: 75 } }],
      }],
    });
    s.track = 0;
    s.setHorizonLock(40);
    s.createClip(0, 1, 1);
    s.setClipNotes(0, 1, () => [48,55,60,63].map((pitch,i) => ({ tick: i * 120, dur: 1440, pitch, vel: 0.8 })));
  });
  await ready(page, 2);
  await page.evaluate(async () => {
    const s = window.__wubl, wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    if (s.playing) s.togglePlay();
    await wait(100);
    window.__wublNativeTiming?.begin();
    s.togglePlay();
    await wait(800);
    window.__wublNativeTiming?.steady();
  });
}

async function probe(page) {
  return page.evaluate(async count => {
    const s = window.__wubl, st = s.studio;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const x0 = st.xruns, l0 = st.lostBlocks;
    const routes = st.routingDiagnostics;
    const native0 = st.audio.diagnostics && {...st.audio.diagnostics};
    const sessions = [...st.devices.values()];
    const before = sessions.map(d => d.blocks);
    const results = [];
    let sample, peak = 0;
    function noteClock(at) {
      const lastClock = st.audio.native ? st.audio.last : null;
      const clockAgeMs = st.audio.native ? at - lastClock : 0;
      const bufferMs = st.audio.native ? 1000 * st.audio.diagnostics.buffer / (st.output?.rate || 48000) : 0;
      const frame = st.audio.native ? st.audibleFrame + 48 * (clockAgeMs - bufferMs) : st.ctx.currentTime * 48000;
      return {frame,clockAgeMs,bufferMs,delay:st.audio.latency * 1000,timestamp:st.ctx?.getOutputTimestamp?.()};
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
      s.noteOn(60, 0.85);
      await wait(80);
      s.noteOff(60);
      const signal = await capture;
      const j = signal.pcm.findIndex(v => Math.abs(v) > 0.0001);
      const onset = j < 0 ? null : signal.frame + Math.floor(j/2);
      const {engineMs,outputMs} = outputLatency({onset,frame,delay,timestamp,at});
      // Exercise UI-originated controls on the live path without changing the first parity sample.
      if (i === 0) { s.setParam('ref-poly','cutoff',1300); s.setParam('ref-fx','drive',12); }
      return { result:{engineMs,outputMs,delay,onset,frame,clockAgeMs,bufferMs}, pcm:signal.pcm, j };
    }
    for (let i = 0; i < count; i++) {
      const current = await captureProbe(i);
      results.push(current.result);
      if (current.j >= 0 && !sample) sample = Array.from(current.pcm.subarray(current.j & ~1, (current.j & ~1) + 2048));
      for (const value of current.pcm) peak = Math.max(peak, Math.abs(value));
    }
    const route = st.routingDiagnostics;
    if (route) for (const k of ['directBlocks','dspBlocks','dspErrors','lostBlocks','skippedBlocks'])
      route[k] = Number.isFinite(route[k]) && Number.isFinite(routes?.[k]) ? route[k] - routes[k] : null;
    const devices = sessions.map((session,i) => ({
      kind: session.info.kind, blocks: session.blocks - before[i], status: session.info.status,
      surface: session.handle.frame.sandbox.value, id: session.info.instanceId,
      latency: session.info.hello.latency ?? 0, projected: !!session.projection?.projected,
    }));
    const native=st.audio.native ? Object.fromEntries(['late','lost','dropped'].map(k=>[k,
      Number.isFinite(st.audio.diagnostics?.[k]) && Number.isFinite(native0?.[k]) ? st.audio.diagnostics[k]-native0[k] : null])) : null;
    return { route, devices, results, sample, peak, native, xruns: st.xruns-x0, lost: st.lostBlocks-l0, buffer: st.audio.diagnostics?.buffer,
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
    const native0 = st.audio.diagnostics && {...st.audio.diagnostics};
    s.noteOn(62,.8);
    await wait(120);
    st.liveNote(0,{kind:'data',data:{action:'expression',note:62,bend:1.75,pressure:.4,slide:.3}});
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
      dspErrors:Number.isFinite(after?.dspErrors) && Number.isFinite(before?.dspErrors) ? after.dspErrors - before.dspErrors : null,
      native:st.audio.native ? Object.fromEntries(['late','lost','dropped'].map(k=>[k,
        Number.isFinite(st.audio.diagnostics?.[k]) && Number.isFinite(native0?.[k]) ? st.audio.diagnostics[k]-native0[k] : null])) : null,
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
  let session;
  const row = { target, channel:target === 'desktop' ? 'electron-native' : process.env.CHANNEL ?? 'headless-shell',
    mode, trial, requestedBuffer, at:new Date().toISOString(), ...artifacts(process.env.DIST) };
  try {
    if (target === 'desktop') {
      assert.ok(row.helperHash && row.buildHash && row.buildHash === row.nativeBuildHash, 'A packaged helper and a matching studio DIST are required');
      process.env.WUBL_DSP = mode;
      session = await desktop('desktop');
      row.channel = 'electron-native';
    } else session = await launch({ dist:process.env.DIST, channel:process.env.CHANNEL, query });
    const { page, version, errors } = session;
    row.version = version;
    row.driver = session.info?.driver ?? 'muted-web';
    if (target === 'desktop') await page.evaluate(installNativeTiming);
    await setup(page);
    Object.assign(row, await probe(page));
    assert.ok(row.devices.every(d=>d.blocks > 0 && d.status==='streaming' && d.surface==='allow-scripts'));
    assert.equal(row.xruns,0,'Missed audio deadline before failure injection');
    assert.equal(row.lost,0,'Lost PCM before failure injection');
    assert.equal(row.devices.find(d=>d.kind==='fx-saturate')?.latency,21);
    assert.ok(row.results.every(r=>r.onset !== null) && Number.isFinite(row.peak) && row.peak>.01, 'Missing live onset');
    if (mode === 'sync' || mode === 'pool') {
      assert.equal(row.route.dsp, mode);
      assert.equal(row.route.dspErrors,0);
      assert.equal(row.route.lostBlocks,0);
      assert.equal(row.route.skippedBlocks,0);
      assert.ok(row.route.dspBlocks > 0 && row.route.directBlocks > 0 && row.devices.every(d=>d.projected));
    }
    row.transition = await transition(page);
    const handoff = row.transition;
    assert.ok(handoff.dryPeak > .01 && handoff.wetPeak > .01 && handoff.tailPeak < .001, 'Held or released key changed across bypass');
    assert.ok(handoff.mounts && handoff.streaming && handoff.bypassBlocks === 0 && handoff.restoredBlocks > 0, 'Invalid stage state at bypass');
    assert.equal(handoff.xruns + handoff.lost,0,'Missed audio at handoff');
    if (target === 'desktop') for (const phase of [row.native,handoff.native]) {
      assert.ok(phase && ['late','lost','dropped'].every(k=>phase[k] === 0),'Native loss counters are missing or nonzero');
    }
    if (mode !== 'frame') assert.equal(handoff.dspErrors,0,'DSP fault at handoff');
    else if (handoff.dspErrors !== null) assert.equal(handoff.dspErrors,0,'DSP fault at handoff');
    row.recovery = await recover(page,mode,{maxGapMs});
    if (row.recovery) {
      const r=row.recovery, held=r.continuity;
      assert.ok(!r.errors.length && r.recovery?.detected && r.recovery?.progressed && r.audible && r.streaming, 'Injected fault was not detected and recovered');
      assert.ok(r.frameAdvance>=48000 && held?.complete && held.heldRecovered && held.withinLimit && held.beforePeak>.01 && held.tailPeak>.01,
        'Held note did not recover within the recorded gap limit');
      assert.ok(r.release?.releaseTailPeak<.001, 'Held note did not release after recovery');
    }
    if (target === 'desktop') {
      if (!row.recovery) await page.evaluate(() => window.__wublNativeTiming?.drain());
      await page.waitForTimeout(250);
      row.nativeTiming = await page.evaluate(() => window.__wublNativeTiming?.finish() ?? null);
      const phases = ['startup', 'steady', ...(row.recovery ? ['afterFault'] : []), 'drain'];
      row.nativeTimingStatus = Object.fromEntries(phases.map(name => [name, nativeTimingStatus(row.nativeTiming?.[name])]));
      assert.ok(Object.values(row.nativeTimingStatus).every(status => status === 'clean'),
        `Native callback budget evidence is dirty or incomplete: ${JSON.stringify(row.nativeTimingStatus)}`);
    } else {
      row.nativeTiming = { status:'unsupported', reason:'Browser runs have no CPAL callback meter.' };
      row.nativeTimingStatus = 'unsupported';
    }
    row.offline = [await exportScene(page), await exportScene(page)];
    assert.equal(row.offline[0].sha,row.offline[1].sha);
    assert.deepEqual(errors,[]);
    verifyArtifacts(row,process.env.DIST);
    const engine = row.results.map(r=>r.engineMs).sort((a,b)=>a-b);
    console.log(target, mode, trial, 'engine ms p50',engine[Math.floor(engine.length/2)].toFixed(2), 'max',engine.at(-1).toFixed(2),
      'XRUNs',row.xruns,'lost',row.lost,'peak',row.peak.toFixed(3),'WAV',row.offline[0].sha.slice(0,10));
  } catch (e) {
    row.failed = true;
    row.error = String(e.stack ?? e);
    if (session?.page) {
      try { row.failureEvidence=await failureEvidence(session.page); }
      catch (error) { row.failureEvidence={error:String(error)}; }
    }
    process.exitCode = 1;
    console.error(target,mode,trial,row.error);
  } finally { appendFileSync(out,JSON.stringify(row)+'\n'); await session?.close(); }
}
