// Module-count sweep (#109). usage: node tests/bench/sweep/sweep.mjs <N,N,...> [throttle=1] [secs=15] [modes=lock,adaptive]
// Env: DIST (studio dist to serve, default apps/studio/dist), QUERY (e.g. '?kehto=worker'), ARM/TRIAL (labels), OUT (jsonl, default test-results/sweep/sweep.jsonl).
// Rows read window.__kehtoBridge (runtimePlacement, getRuntimeWorkerStats) when the build exposes it.
// Each N gets a fresh browser. Duplicate the dense song's tracks up to the track limit, then add effects.
import { requestedScope, throttleEvidence, throttleTargets } from './throttle-targets.mjs';
import { legacyPrototype, routingEvidence } from './production-config.mjs';
import { installStartup, installStartupFormatting } from './startup.mjs';
import { awaitOpenCounters, openCounters, installClockProof, droppedOutput, validClockProof } from './clock-proof.mjs';
import { installNativeTiming, nativeTimingStatus } from './native-timing.mjs';
import { installProbe, prepareStartupProbe } from './probe.mjs';
import { startProfile } from './profile.mjs';
import { checkGrooveMeters, validGrooveMeters } from './groove.mjs';
import { watchWebOutput } from './output-trace.mjs';
import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { RING_TRACKS as MAX_TRACKS, RINGS } from '../../../packages/engine/src/mix.ts';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { watchSession } from './session-status.mjs';
import { launch, ready, sample, cpuDelta, layoutHash, OUT_DIR } from './lib.mjs';
import { launchBenchmark as launchDesktop } from '../../../apps/desktop/test/session.mjs';

const Ns = (process.argv[2] ?? '16').split(',').map(Number);
const throttleScope = requestedScope(process.env);
const throttle = Number(process.argv[3] ?? 1);
const secs = Number(process.argv[4] ?? 15);
const modes = (process.argv[5] ?? 'lock,adaptive').split(',');
const dist = resolve(process.env.DIST ?? 'apps/studio/dist');
const buildIds = artifacts(dist);
const { buildHash, nativeBuildHash, helperHash } = buildIds;
const out = process.env.OUT ?? OUT_DIR + '/sweep.jsonl';
mkdirSync(dirname(out), {recursive:true});
if (!Ns.every(n => Number.isInteger(n) && n >= 16 && n <= 128) || !Number.isFinite(secs) || secs <= 0 ||
    !Number.isFinite(throttle) || throttle < 1 || !modes.every(m => m === 'lock' || m === 'adaptive')) throw Error('Invalid sweep settings');
const trackLimit = Number(process.env.TRACK_LIMIT ?? MAX_TRACKS);
if (!Number.isInteger(trackLimit) || trackLimit < 8 || trackLimit > MAX_TRACKS) throw new Error(`TRACK_LIMIT must be 8..${MAX_TRACKS}`);
const layout = process.env.LAYOUT ?? 'dense';
if (!['dense', 'reference', 'groove', 'blend'].includes(layout)) throw new Error('Unsupported LAYOUT');
if (legacyPrototype(process.env)) throw Error('Prototype DSP settings are unsupported in production benchmarks');
const experiment = Object.fromEntries(['QUERY','WUBL_SINK_WORKER','WUBL_RUNTIME_WORKER','PROFILE','WEB_TIMING']
  .map(k => [k,process.env[k] ?? '']));
const timeout = Number(process.env.READY_TIMEOUT_MS ?? 30000);
async function deadline(promise, ms, label) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + ' timed out')), ms); })]); }
  finally { clearTimeout(timer); }
}
const EXTRA = ['fx-comp', 'fx-saturate', 'fx-eq', 'fx-filter', 'fx-delay', 'fx-tape'];

async function build(page, N) {
  return page.evaluate(async ({ N, EXTRA, MAX_TRACKS }) => {
    const s = window.__wubl;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const count = () => s.project.tracks.reduce((n, t) => n + (t.instrument ? 1 : 0) + t.effects.length, 0);
    const notes = [];
    // Duplicate the originals until N is reached or the build runs out of tracks.
    const base = s.project.tracks.length;
    let copy = 0;
    while (count() < N && s.project.tracks.length < MAX_TRACKS) {
      const i = copy % base; // copy original i, place it at the end
      const per = s.project.tracks[i].effects.length + 1;
      if (count() + per > N) break;
      const before = s.project.tracks.length;
      s.dropTrack(i, before, true);
      if (s.project.tracks.length === before) break; // DIST can point to an older build.
      copy++;
      await wait(30);
    }
    let round = 0;
    while (count() < N) {
      let added = false;
      for (let t = 0; t < s.project.tracks.length && count() < N; t++) {
        const tr = s.project.tracks[t];
        if (tr.effects.length >= 8) continue;
        const before = count();
        s.addDevice(EXTRA[(round * 2 + (t % 2)) % EXTRA.length], t);
        await wait(20);
        if (count() > before) added = true;
      }
      if (!added) { notes.push('every track has 8 effects'); break; }
      round++;
    }
    return { modules: count(), tracks: s.project.tracks.length, notes };
  }, { N, EXTRA, MAX_TRACKS: trackLimit });
}

// A controlled workload with the same instrument and effect on every track. All tracks play the same
// four-voice pattern through one real insert so a missed route cannot look like a faster synth.
const paired = layout === 'reference' || layout === 'blend';
async function reference(page, count) {
  if (count % 2 || count / 2 > trackLimit) throw new Error('Reference layout requires pairs and one track per pair');
  return page.evaluate(async ({count,blend}) => {
    const s = window.__wubl, p = s.project;
    const tracks = Array.from({length: count / 2}, (_, i) => ({
      ...p.tracks[0], id:'ref-'+i, name:'Reference '+(i+1), slots:p.tracks[0].slots.map(() => null),
      mute:false, solo:false, sends:[], pan:0, volume:-12,
      instrument: { id:'ref-poly-'+i, kind:'poly', params:{ atk:1, rel:80, noise:0 } },
      effects: [blend
        ? { id:'ref-fx-'+i, kind:'fx-filter', params:{ drive:24, cutoff:960, mix:100 }, mix:.60, ms:[undefined,'mid','side'][i%3] }
        : { id:'ref-fx-'+i, kind:'fx-saturate', params:{ drive:8, mix:75 } }],
    }));
    s.replaceProject({ ...p, bpm:120, masterVolume:-40, masterEffects:[], returns:[], arrangement:undefined, tracks });
    for (let i=0; i<tracks.length; i++) {
      s.createClip(i, 1, 1);
      s.setClipNotes(i, 1, () => [48,55,60,63].map((pitch,j) => ({
        tick: j*120, dur: 3000, pitch:pitch+i%5, vel:.75,
      })));
    }
    if (!s.placeScene(1,0,256)) throw new Error('Missing reference scene');
    await s.studio.syncDevices();
    return {modules:count,tracks:tracks.length,notes:[]};
  }, {count,blend:layout==='blend'});
}

async function play(page,pid,lock,secs) {
  if (process.env.WEB_TIMING !== '1') return measure(page,pid,lock,secs);
  if (process.env.TARGET === 'desktop' || process.env.PROFILE === '1') {
    throw Error('Run WEB_TIMING on web separately from PROFILE and native trials');
  }
  const output = await watchWebOutput(page);
  try {
    return await measure(page,pid,lock,secs,output);
  } finally { await output.cleanup(); }
}

async function measure(page, pid, lock, secs, output) {
  await page.evaluate(prepareStartupProbe);
  await page.evaluate(installClockProof,lock);
  await page.evaluate(installNativeTiming);
  const started = await page.evaluate(() => {
    const st = window.__wubl.studio;
    return { xruns: st.xruns, lost: st.lostBlocks,
      nativeLost: st.audio?.diagnostics?.lost ?? null, late: st.audio?.diagnostics?.late ?? null, dropped: st.audio?.diagnostics?.dropped ?? null };
  });
  if (output) await output.mark('startup');
  await page.evaluate(() => {
    const s = window.__wubl;
    window.__clockProof.mark('startup');
    window.__wublNativeTiming?.begin();
    s.seek(56 * 3840); window.__watchPlaybackStart(); s.togglePlay();
  });
  await page.waitForTimeout(2000); // startup settles
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable').catch(() => { /* Optional metrics remain unavailable. */ });
  const metrics = () => cdp.send('Performance.getMetrics').then(({metrics}) => Object.fromEntries(metrics.map(m => [m.name, m.value]))).catch(() => ({}));
  const workerStats = () => page.evaluate(async () => await window.__wubl.studio.host.getRuntimeWorkerStats?.() ?? null);
  const wa = await workerStats();
  if (output) await output.mark('steady');
  const prior = await metrics();
  const a = sample(pid);
  const tw = performance.now();
  const profiler = process.env.PROFILE === '1' ? await startProfile(page) : null;
  await page.evaluate(installProbe, RINGS);
  const r = await page.evaluate(async ({secs, started}) => {
    const s = window.__wubl, st = s.studio;
    window.__clockProof.mark('steady');
    window.__wublNativeTiming?.steady();
    window.__wublRouterMeter?.begin();
    const x0 = st.xruns, lost0 = st.lostBlocks, f0 = st.audibleFrame, t0 = performance.now();
    const native0 = st.audio?.diagnostics && {...st.audio.diagnostics};
    const startupCounts = (start,native,route) => ({
      xruns:x0-start.xruns, lost:lost0-start.lost, skipped:window.__wublProbe.startupSkipped,
      sinkErrors:route?.sinkErrors ?? null,
      sinkWorkerFailures:route?.sinkWorkerFailures ?? null,
      nativeLost:start.nativeLost===null ? null : native.lost-start.nativeLost,
      late:start.late===null ? null : native.late-start.late,
      dropped:start.dropped===null ? null : native.dropped-start.dropped,
    });
    const startup = startupCounts(started,native0,st.routingDiagnostics);
    const skip0 = st.skippedBlocks;
    let peak = 0, lastTick = t0, reduced = 0, frames = 0, previous = x0;
    const hs = [], heap = [], uiDelay = [], rafGaps = [], fps = new Set(), bad = new Set();
    let lastFrame, raf;
    const onFrame = at => {
      if (lastFrame !== undefined) rafGaps.push(at - lastFrame);
      lastFrame = at;
      frames++;
      raf = requestAnimationFrame(onFrame);
    };
    raf = requestAnimationFrame(onFrame);
    while (performance.now() - t0 < secs * 1000) {
      await new Promise(r => setTimeout(r, 100));
      const tick = performance.now();
      uiDelay.push(Math.max(0, tick - lastTick - 100));
      lastTick = tick;
      if (performance.memory) heap.push(performance.memory.usedJSHeapSize);
      peak = Math.max(peak, ...st.meters.master);
      if (st.xruns > previous) bad.add(Math.floor((tick - t0) / 1000));
      previous = st.xruns;
      hs.push(st.horizonLock ?? st.horizonMs);
      if (st.performanceReport) {
        reduced = Math.max(reduced, st.performanceReport.reduced);
        fps.add(st.performanceReport.fps);
      }
    }
    cancelAnimationFrame(raf);
    const elapsed = performance.now() - t0;
    const routerTiming = window.__wublRouterMeter?.finish();
    window.__clockProof.mark('drain');
    window.__wublNativeTiming?.drain();
    window.__wublProbe.pause();
    const stats = v => {
      v.sort((a,b) => a-b);
      const q = n => v[Math.max(0,Math.ceil(v.length*n)-1)];
      return { n:v.length, p05:q(.05), median:q(.5), p95:q(.95), p99:q(.99), max:q(1) };
    };
    const nativeEnd = st.audio?.diagnostics;
    const native = native0 && nativeEnd ? { callbacks: nativeEnd.callbacks - native0.callbacks, late: nativeEnd.late - native0.late,
      lost: nativeEnd.lost - native0.lost, dropped: nativeEnd.dropped - native0.dropped, buffer: nativeEnd.buffer } : null;
    return { elapsed, native, startup, startupXruns: startup.xruns, routerTiming,
      schedulerSkipped: skip0 === undefined ? null : st.skippedBlocks - skip0, audioSec: (st.audibleFrame - f0) / 48000, xruns: st.xruns - x0, badSeconds: bad.size,
      uiDelay: stats(uiDelay), rafGaps: stats(rafGaps), displayFps: [...fps], frames, heapBytes: stats(heap),
      adaptiveQuality: st.performanceReport?.adaptiveQuality ?? false, reduced, liveLatencyMs: st.liveLatencyMs,
      horizonFinal: st.horizonLock ?? st.horizonMs, horizonMax: Math.max(...hs), horizon: stats(hs), peak, lost: st.lostBlocks - lost0,
      streaming: s.devices.filter(d => d.status === 'streaming').length,
      statuses: s.devices.reduce((o, d) => ((o[d.status] = (o[d.status] ?? 0) + 1), o), {}) };
  }, {secs, started});
  const pendingProfile = profiler?.stop();
  const b = sample(pid);
  const ms = performance.now() - tw;
  const after = await metrics();
  if (output) await output.mark('drain');
  await cdp.detach().catch(() => { /* The page may have already closed. */ });
  const clockSeconds = after.Timestamp - prior.Timestamp;
  r.page = {};
  for (const key of ['ThreadTime','TaskDuration','ScriptDuration','RecalcStyleDuration','LayoutDuration']) {
    const delta = after[key] - prior[key];
    if (Number.isFinite(delta) && clockSeconds > 0) r.page[key+'MsPerSec'] = +(1000*delta/clockSeconds).toFixed(2);
  }
  if (layout === 'groove' && clockSeconds > 0) {
    for (const key of ['LayoutCount','RecalcStyleCount']) {
      const delta = after[key] - prior[key];
      if (Number.isFinite(delta)) r.page[key+'PerSec'] = +(delta / clockSeconds).toFixed(2);
    }
  }
  const wb = await workerStats();
  // Page identity comes from CDP. Process CPU includes utility and isolated renderer processes.
  r.renderer = {mainMsPerSec:r.page.ThreadTimeMsPerSec};
  r.worker = wa && wb ? { busyMsPerSec: +((wb.busyMs - wa.busyMs) / (ms / 1000)).toFixed(1), msgPerSec: Math.round((wb.messages - wa.messages) / (ms / 1000)) } : null;
  r.placement = await page.evaluate(() => window.__wubl.studio.host.runtimePlacement ?? 'main');
  // Account for every scheduled block, including in-flight effects and callback receipts, without
  // charging the drain against the measured CPU or extending the schedule under test.
  await page.waitForTimeout(250);
  Object.assign(r, await page.evaluate(async () => {
    await window.__wublNativeTiming?.waitForDrain();
    const probe = window.__wublProbe.finish();
    return {...probe,nativeTiming:window.__wublNativeTiming?.finish() ?? null,clockProof:window.__clockProof.finish()};
  }));
  if (r.native && r.nativeTiming?.steady) r.native.workMicros = r.nativeTiming.steady.maxMicros;
  if (output) r.webOutput=await output.finish(r.elapsed);
  if (layout === 'groove') r.groove = await page.evaluate(checkGrooveMeters);
  await page.evaluate(() => window.__wubl.togglePlay());
  await page.waitForTimeout(500);
  r.cpu = cpuDelta(a, b);
  if (r.routerTiming) r.experiment = { ...experiment, PROFILE: '1' };
  r.rssMiB = b.rss;
  if (pendingProfile) r.profile = await pendingProfile;
  return r;
}

async function buildReady(page, built, N) {
  try {
    await ready(page, built.modules, timeout);
    if (built.modules !== N) throw new Error(`Requested ${N} modules, built ${built.modules}`);
    return null;
  } catch (e) { return String(e).slice(0, 500); }
}

// Read the page's resource timings once, before building the test song.
// Browser integration tests separately prove which exports actually ran.
function openedStudio() {
  window.__wubl.setMaster(-40);
  return performance.getEntriesByType('resource')
    .filter(r => /\.wasm(?:[?#]|$)/.test(r.name))
    .map(r => ({ path: new URL(r.name).pathname, bytes: r.decodedBodySize, ms: r.duration }));
}

for (const N of Ns) for (const mode of modes) {
  const identity = { experiment, startupProfile: process.env.STARTUP === '1', arm: process.env.ARM ?? 'local', trial: Number(process.env.TRIAL ?? 0), N, mode, throttle, throttleScope, trackLimit, layout, secs, ...buildIds,
    at: new Date().toISOString(), channel: process.env.TARGET === 'desktop' ? 'electron-native' : process.env.CHANNEL ?? 'headless-shell' };
  let run;
  const launchAt = performance.now();
  try {
    if (!buildHash) throw Error('A built studio DIST is required');
    if (process.env.TARGET === 'desktop' && (!helperHash || nativeBuildHash !== buildHash)) {
      throw Error('A packaged helper and a matching studio DIST are required for native measurements');
    }
    run = process.env.TARGET === 'desktop'
      ? await launchDesktop('desktop', {throttle:1})
      : await launch({ channel:process.env.CHANNEL, dist:process.env.DIST, query:process.env.QUERY ?? '' });
  }
  catch (e) { appendFileSync(out, JSON.stringify({...identity, failed:true, error:String(e.stack || e)})+'\n'); console.error('FAILED',N,e); process.exitCode=1; continue; }
  const { page, pid, version, close, errors } = run;
  const sessionStatus = watchSession(run);
  identity.driver = run.info?.driver ?? 'muted-web';
  try {
    await ready(page, 16);
    identity.ready16Ms = performance.now() - launchAt;
    identity.wasmResources = await page.evaluate(openedStudio);
    const built = await deadline(paired ? reference(page, N) : build(page, N), timeout, 'Build');
    identity.layoutHash = await layoutHash(page);
    const readyErr = await buildReady(page, built, N);
    const st = await page.evaluate(() => ({ devices: window.__wubl.devices.length, statuses: window.__wubl.devices.reduce((o, d) => ((o[d.status] = (o[d.status] ?? 0) + 1), o), {}), errors: window.__wubl.devices.filter((d) => d.error).map((d) => d.kind + ': ' + d.error).slice(0, 5), iframes: document.querySelectorAll('iframe').length, sinks: (window.__wubl.studio.host.sinks ?? []).map((k) => k.channels), kinds: window.__wubl.devices.reduce((o, d) => ((o[d.kind] = (o[d.kind] ?? 0) + 1), o), {}) }));
    if (readyErr) {
      appendFileSync(out, JSON.stringify({ ...identity, version, built, readyErr, mount: st, failed: true }) + '\n');
      console.error('FAILED', N, readyErr); process.exitCode = 1; continue;
    }
    if (layout === 'groove') {
      await page.evaluate(() => window.__wubl.setLayout(l => ({ ...l, centre:{ view:'groove' } })));
      await page.locator('.gv .mixrow').waitFor({state:'visible', timeout:5000});
    }
    const allFrames = throttleScope === 'frames';
    const targets = throttle > 1 || allFrames ? await throttleTargets(page, allFrames) : null;
    if (targets) await targets.apply(throttle);
    // Apply the lock before settling, outside the measured first-plan delay.
    await page.evaluate(lock => window.__wubl.setHorizonLock(lock), mode === 'lock' ? 40 : null);
    await page.waitForTimeout(1500);
    await awaitOpenCounters(page);
    {
      if (process.env.STARTUP === '1') { await page.evaluate(installStartupFormatting); await page.evaluate(installStartup); }
      const r = await deadline(play(page, pid, mode === 'lock' ? 40 : null, secs), secs * 1000 + 20000, 'Playback');
      if (process.env.STARTUP === '1') r.startupTrace = await page.evaluate(() => window.__wublStartupTrace.finish());
      const invalid = [];
      if (allFrames) {
        identity.throttleTargets = {...targets.detail,unchanged:targets.unchanged()};
        if (!throttleEvidence(identity)) invalid.push('renderer coverage changed during playback');
      }
      if (!(r.peak > 0)) invalid.push('silent output');
      if (layout === 'groove' && !validGrooveMeters(r.groove,built.tracks)) invalid.push('missing or incorrect Groove meters');
      if (r.silentTracks.length) invalid.push('silent tracks with notes: ' + r.silentTracks.join(','));
      if (paired && r.trackPeaks.some(v => !(v > 0))) invalid.push('reference track silent');
      if (!r.expectedReplies || r.audioSec <= 0) invalid.push('playback did not advance');
      if (r.streaming !== built.modules) invalid.push('not all modules streaming');
      if (r.adaptiveQuality || r.reduced) invalid.push('quality changed');
      if (r.modulesExpected !== N) invalid.push('wrong module count');
      if (r.expectedReplies < 0.96 * secs * 48000 / 512) invalid.push('insufficient rendered time');
      if (r.moduleSends !== r.expectedReplies * N) invalid.push('inconsistent module sends');
      if (!routingEvidence(r,experiment,r.expectedReplies * N)) invalid.push('requested routing not observed for every stage');
      if (!Number.isSafeInteger(r.drain.skipped)) invalid.push('no drain schedule observed');
      if (!validClockProof(r.clockProof,process.env.TARGET === 'desktop',mode === 'lock' ? 40 : null)) invalid.push('clock target or lock did not match');
      if (mode === 'lock' && r.horizonMax !== 40) invalid.push('horizon lock changed');
      if (process.env.TARGET === 'desktop' && (!(r.native?.callbacks > 0) ||
          [r.native?.late,r.native?.dropped,r.native?.lost,r.startup?.late,r.startup?.dropped,r.startup?.nativeLost,
           r.drain.late,r.drain.dropped,r.drain.nativeLost].some(v => !Number.isFinite(v) || v < 0))) {
        invalid.push('native counters missing or reset');
      }
      if (invalid.length || errors.length) process.exitCode = 1;
      const clean = !droppedOutput(r.clockProof,'steady','drain') && r.webOutput?.status !== 'dirty' && !invalid.length && !errors.length && !Object.values(r.drain).some(n => n !== null && n !== 0) && !r.xruns && !r.lost && !r.skipped && !r.schedulerSkipped && !r.overdueIncomplete
        && !r.missingModuleReplies && !r.duplicateModuleReplies && !r.latePcmReplies
        && !r.native?.late && !r.native?.lost && !r.native?.dropped && !r.route?.sinkErrors && !r.route?.sinkWorkerFailures;
      const nativeTarget = process.env.TARGET === 'desktop';
      const steadyTiming = nativeTarget ? nativeTimingStatus(r.nativeTiming?.steady) : 'clean';
      const startupTiming = nativeTarget ? nativeTimingStatus(r.nativeTiming?.startup) : 'clean';
      const drainTiming = nativeTarget ? nativeTimingStatus(r.nativeTiming?.drain) : 'clean';
      r.clean = !clean || steadyTiming === 'dirty' || drainTiming === 'dirty' ? false : steadyTiming === 'incomplete' || drainTiming === 'incomplete' ? null : true;
      if (r.clean && r.webOutput?.status === 'incomplete') r.clean = null;
      if (r.clean && !openCounters(r.clockProof,'steady','drain')) r.clean = null;
      r.cleanFromStart = droppedOutput(r.clockProof,'startup') || r.clean === false || startupTiming === 'dirty' || Object.values(r.startup).some(value => value !== null && value !== 0) ? false
        : r.clean === null || startupTiming === 'incomplete' || !openCounters(r.clockProof,'startup') ? null : true;
      if (nativeTarget && (r.clean !== true || r.cleanFromStart !== true)) process.exitCode = 1;
      const row = { invalid, failed: invalid.length > 0 || errors.length > 0, ...identity, version, built, readyErr, mount: st, ...r, pageErrors: errors.slice(0, 3) };
      verifyArtifacts(identity, dist);
      appendFileSync(out, JSON.stringify(row) + '\n');
      console.log(N, built.modules, built.tracks, mode, 'x' + throttle, r.clean === null ? 'incomplete' : r.clean ? 'clean' : 'miss', 'xruns', r.xruns, 'badSec', r.badSeconds, 'startup', r.startupXruns, 'marginP5', r.margin.p05?.toFixed(1), 'replyP99', r.reply.p99?.toFixed(1), 'replies', r.reply.n + '/' + r.expectedReplies, 'cpu', r.cpu.pct.toFixed(0) + '%', 'renderer', r.cpu.per.renderer?.toFixed(0), 'main', r.page.ThreadTimeMsPerSec, 'H', r.horizonFinal, 'Hmax', r.horizonMax, 'streaming', r.streaming, readyErr ? 'READYERR' : '');
    }
  } catch (e) {
    appendFileSync(out, JSON.stringify({...identity, failed:true, error:String(e.stack || e), session:await sessionStatus()})+'\n');
    console.error('FAILED',N,e); process.exitCode=1;
  } finally { await close(); }
}
