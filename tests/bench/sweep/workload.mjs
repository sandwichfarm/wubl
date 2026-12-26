// Realistic, reproducible integration workload for sweep runs; unlike the module-count sweep this includes
// musical dependencies, real OP-1 vocoders, a live-sidechain FIFO, editor changes, and offline renders.
// Env: DIST, WUBL_BENCH_DIR, CHANNEL, TARGET=browser|desktop, QUERY, ARM, TRIAL,
// WORKLOAD_START=immediate|settled, DURATION_SEC (default 300), OUT. Both paired arms should use the same labels and settings.
import { legacyPrototype } from './production-config.mjs';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { layoutProof } from '../standalone/chains.mjs';
import { watchSession } from './session-status.mjs';
import { launch, ready, sample, cpuDelta, endingCpu, layoutHash, OUT_DIR } from './lib.mjs';
import { inspectEditors } from './editor-probe.mjs';
import { installCaptureFlow, validCaptureFlow, installInputSteps, validInputSteps } from './capture-flow.mjs';
import { installProbe, prepareStartupProbe } from './probe.mjs';
import { installWorkloadInput, setupWorkload, selectWorkloadScene, renderWorkloadScene } from './workload-scene.mjs';
import { matchingExports, pathChecks, streamingThroughout, validMatrixExport } from './workload-checks.mjs';
import { editorCadence, editorSummary } from './workload-cadence.mjs';
import { closePlayback, markedExport, observePlayback } from './workload-observation.mjs';
import { installClockProof, browserOutputStatus, awaitOpenCounters, openCounters, droppedOutput, validClockProof } from './clock-proof.mjs';
import { installNativeTiming, nativeTimingStatus } from './native-timing.mjs';
import { launchBenchmark as launchDesktop, starter } from '../../../apps/desktop/test/session.mjs';
import { MASTER_RING, RING_TRACKS, RINGS } from '../../../packages/engine/src/mix.ts';

if (legacyPrototype(process.env)) throw Error('Prototype DSP settings are unsupported in production benchmarks');
const target = process.env.TARGET ?? 'browser';
const duration = Number(process.env.DURATION_SEC ?? 300);
const cpuAfter = Number(process.env.WORKLOAD_CPU_AFTER ?? 0);
if (!Number.isFinite(cpuAfter) || cpuAfter<0 || (cpuAfter && duration-cpuAfter<6)) {
  throw Error('WORKLOAD_CPU_AFTER must leave at least six seconds to observe');
}
const modules = Number(process.env.WORKLOAD_MODULES ?? 0);
const throttle = Number(process.env.THROTTLE ?? 1);
const mode = process.env.MODE ?? 'adaptive';
const startMode = process.env.WORKLOAD_START ?? 'immediate';
const standalone = process.env.FLOW_MATRIX === '1';
if (!['immediate','settled'].includes(startMode)) throw Error('WORKLOAD_START must be immediate or settled');
if (!Number.isInteger(modules) || modules < 0 || modules > 128) throw Error('WORKLOAD_MODULES must be 0..128');
if (!Number.isFinite(throttle) || throttle < 1 || !['adaptive','lock'].includes(mode)) throw Error('Invalid mode or throttle');
const editorAudit = standalone ? 'check' : process.env.EDITOR_AUDIT;
const trackCapture = process.env.CAPTURE_FLOW === '1';
const stepInput = process.env.CAPTURE_STEPS === '1';
if (stepInput && (!trackCapture || startMode!=='settled' || mode!=='adaptive' || duration<10)) {
  throw Error('CAPTURE_STEPS requires CAPTURE_FLOW=1 WORKLOAD_START=settled MODE=adaptive and at least 10 seconds');
}
const query = process.env.QUERY ?? '?starter';
const experiment = Object.fromEntries(['QUERY','WUBL_SINK_WORKER','WUBL_RUNTIME_WORKER','PROFILE'].map(k => [k, process.env[k] ?? '']));
const queryFlags = new URLSearchParams(query.replace(/^\?/,''));
const requested = { runtimeWorker: process.env.WUBL_RUNTIME_WORKER === '1' || (target === 'browser' && queryFlags.get('kehto') === 'worker'),
  sinkWorker: process.env.WUBL_SINK_WORKER === '1' || (target === 'browser' && queryFlags.get('sink') === 'worker') };
if (!['browser', 'desktop'].includes(target)) throw new Error('TARGET must be browser or desktop');
if (!Number.isFinite(duration) || duration < 1 || duration > 3600) throw new Error('DURATION_SEC must be 1..3600');
const dist = resolve(process.env.DIST ?? 'apps/studio/dist');
const outFile = process.env.OUT ?? resolve(OUT_DIR, 'workload.jsonl');
const build = artifacts(dist);
const { buildHash, nativeBuildHash, helperHash } = build;
const identity = {
  kind: stepInput ? 'synthetic-horizon-bursts' : 'realistic-audio-workload',
  startMode, ...(editorAudit ? {editorAudit} : {}), ...(cpuAfter ? {cpuAfter} : {}), target, modules, throttle, mode, arm: process.env.ARM ?? null,
  trial: process.env.TRIAL === undefined ? null : Number(process.env.TRIAL),
  dist: target === 'browser' ? dist : null, wublBenchDir: process.env.WUBL_BENCH_DIR ?? null,
  at: new Date().toISOString(), ...build,
  channel: target === 'desktop' ? 'electron-native' : process.env.CHANNEL ?? 'headless-shell',
  query: target === 'browser' ? query : null, durationSec: duration, experiment, requested,
};
if (identity.trial !== null && !Number.isInteger(identity.trial)) throw new Error('TRIAL must be an integer');
let session, sessionStatus, observation;
let ledger;
let partial;
const errors = [];
const checks = [];
try {
  if (target === 'desktop' && (!helperHash || nativeBuildHash !== buildHash)) throw Error('A packaged helper and a matching studio DIST are required');
  session = target === 'desktop'
    ? await launchDesktop('desktop', {throttle:1})
    : await launch({ dist, channel: process.env.CHANNEL, query });
  const { page, version } = session;
  sessionStatus = watchSession(session);
  const check = (name, ok, detail, phase = 'sustained') => { checks.push({ name, ok: !!ok, detail: detail ?? null, phase }); };
  // The shared launcher starts listening before the first navigation.
  errors.push(...session.errors);
  page.on('pageerror', (e) => errors.push(String(e)));
  identity.driver = session.info?.driver ?? 'muted-web';
  if (target === 'desktop') await starter(page);
  else await ready(page, 7);
  if (editorAudit) await inspectEditors(page,editorAudit);
  await page.evaluate(prepareStartupProbe);
  await page.evaluate(installClockProof,mode === 'lock' ? 40 : null);
  // The helper is deliberately optional in browser runs, which have no CPAL callback meter.
  if (target === 'desktop') await page.evaluate(installNativeTiming);

  const input = await installWorkloadInput(session, target);

  if (throttle > 1) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate:throttle });
  }
  const spec = { arm:identity.arm, fixture:'workload', count:modules };
  if (standalone) observation = await observePlayback(session, {
    ...spec, seconds:duration, workerMode:process.env.FLOW_WORKER_MODE, t15:cpuAfter===15, t15On:'steady-start',
  });
  let setup = await page.evaluate(setupWorkload, { RING_TRACKS, MASTER_RING, modules, startMode, deferPlay:standalone });
  await observation?.admitted();
  if (startMode === 'settled') await awaitOpenCounters(page);
  if (standalone || startMode === 'settled') {
    await observation?.play();
    setup = await page.evaluate(() => window.__beginWorkload());
  }
  partial = {setup,liveInput:input};
  if (standalone) Object.assign(identity, await layoutProof(page, spec));
  else identity.layoutHash = await layoutHash(page);
  check('both real OP-1 vocoders loaded and declare sidechain', setup.vocoders.length === 2 && setup.vocoders.every((v) => v.hello?.name === 'vocoder' && v.hello?.sidechain === true), setup.vocoders.map((v) => [v.hello?.name, v.hello?.sidechain]));
  check('first vocoder is connected to a track source', setup.vocoders[0]?.sidechain?.kind === 'track' && setup.vocoders[0]?.sidechain?.track === 0, setup.vocoders[0]?.sidechain);
  check('second vocoder is connected to LIVE', setup.vocoders[1]?.sidechain?.kind === 'live', setup.vocoders[1]?.sidechain);
  check('return and master effects are installed', setup.returnIndex !== null && setup.loaded.some((d) => d.kind === 'fx-reverb' && d.status === 'streaming') && setup.loaded.some((d) => d.kind === 'fx-squash' && d.status === 'streaming'), setup.loaded.filter((d) => ['fx-reverb', 'fx-squash'].includes(d.kind)));
  check('dense timeline and deliberate song loop are installed', setup.regionCount >= setup.sceneRows.length * 2 && setup.sceneRows.length >= 2 && setup.loop.on && setup.loop.startTick === 0 && setup.loop.endTick === setup.timelineTicks, { rows: setup.sceneRows, regions: setup.regionCount, loop: setup.loop });
  check('two nonzero sends reach the return', setup.sends.length === 2 && setup.sends.every((send) => send && Number.isFinite(send.db) && send.db < 0), setup.sends);
  try {
    await page.waitForFunction(() => window.__wubl.live === 'on' && window.__wubl.studio.liveStats()?.frames > 0, null, { timeout:10000 });
  } catch (error) {
    input.liveReady = false;
    input.liveError = String(error);
  }
  input.liveReady = input.liveReady ?? true;
  check('synthetic live input path is available', input.supported && input.liveReady, input);

  if (trackCapture) await page.evaluate(installCaptureFlow);
  if (stepInput) await page.evaluate(installInputSteps);
  await page.evaluate(installProbe, RINGS);
  const before = await page.evaluate(() => {
    const st = window.__wubl.studio;
    return { xruns:st.xruns, lost:st.lostBlocks, skipped:window.__wublProbe.startupSkipped, native:st.audio.diagnostics ? {...st.audio.diagnostics} : null };
  });
  const a = standalone ? null : sample(session.pid);
  let later;
  const editorViews = [];
  let loopRestarts = 0, previousTick = null;
  let maxPeak = 0;
  const uiMs = [], samples = [], transitionMs = [], frameMs = [];
  const affected = new Set();
  let previousXruns = before.xruns;
  const pathPeaks = { source: 0, trackVocoder: 0, liveVocoder: 0, return: 0, masterChain: 0, masterOutput: 0 };
  const statusCounts = {};
  await observation?.steadyStart();
  const cadence = editorCadence(duration);
  for (;;) {
    const request = await cadence.take(ms => page.waitForTimeout(ms));
    if (!request) break;
    const {mode} = request;
    const begin = performance.now();
    const snapshot = await page.evaluate(async ({ mode, returnRing, masterRing }) => {
      const s = window.__wubl;
      const start = performance.now();
      s.usePreset(mode);
      // Record the synchronous command plus one microtask checkpoint. Do
      // not include geometry checks or either frame opportunity in this time.
      await Promise.resolve();
      const js = performance.now() - start;
      // A frame opportunity after Svelte has applied the change. This is not a GPU presentation timestamp.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const afterFrameMs = performance.now() - start;
      const report = s.studio.performanceReport ?? null;
      function projectReport() {
        return report ? { active: report.active, calibration: report.calibration, load: report.load, headroom: report.headroom,
        horizonMs: report.horizonMs, fps:report.fps, adaptiveQuality:report.adaptiveQuality, reduced:report.reduced, replyP99: report.replyP99, callbackMs: report.callbackMs, xruns: report.xruns,
        tracks: (report.tracks ?? []).map(({ track, ms }) => ({ track, ms })) } : null;
      }
      function transportState() {
        return { view:s.layout?.centre?.view, x:s.xruns ?? s.studio.xruns ?? 0,
          horizon:s.studio.horizonLock ?? s.studio.horizonMs };
      }
      function countStatuses() {
        return s.devices.reduce((counts, device) => ((counts[device.status] = (counts[device.status] ?? 0) + 1), counts), {});
      }
      function measurePeaks() {
        const peaks = s.meters.peaks;
        const master = s.meters?.master ?? [];
        return { peak:Math.max(0, ...master, ...peaks), pathPeaks:{
          source:peaks[0] ?? 0, trackVocoder:peaks[4] ?? 0, liveVocoder:peaks[5] ?? 0,
          return:returnRing === null ? 0 : peaks[returnRing] ?? 0, masterChain:peaks[masterRing] ?? 0,
          masterOutput:Math.max(0, ...master) } };
      }
      const peakData = measurePeaks();
      const valid = window.__validEditor?.(mode);
      return { js,valid, afterFrameMs, playing:s.playing, ...transportState(),
        tick:s.songTick, frame:s.studio.audibleFrame, ...peakData, statuses:countStatuses(),
        live: s.live, liveLevel: s.liveLevel, liveFrames: s.studio.liveStats()?.frames ?? 0,
        liveStats: s.studio.liveStats(), trackSc: s.sidechainOf(4)?.kind, liveSc: s.sidechainOf(5)?.kind,
        report:projectReport(), reportSeq:s.studio.reports?.seq ?? null };
    }, { mode, returnRing: setup.returnRing, masterRing: setup.masterRing });
    if (previousTick !== null && snapshot.tick !== null && snapshot.tick < previousTick - 1) loopRestarts++;
    previousTick = snapshot.tick;
    if (snapshot.view) editorViews.push(snapshot.view);
    if (editorAudit && !snapshot.valid) errors.push('unexpected retained editor visibility');
    if (snapshot.trackSc !== 'track' || snapshot.liveSc !== 'live') errors.push('sidechain connection changed during playback');
    maxPeak = Math.max(maxPeak, snapshot.peak);
    for (const [key, value] of Object.entries(snapshot.pathPeaks)) pathPeaks[key] = Math.max(pathPeaks[key], value);
    if (snapshot.report?.adaptiveQuality || snapshot.report?.reduced) errors.push('adaptive quality was active');
    for (const [status, count] of Object.entries(snapshot.statuses)) statusCounts[status] = (statusCounts[status] ?? 0) + count;
    const roundTripMs = performance.now() - begin;
    uiMs.push(roundTripMs);
    frameMs.push(snapshot.afterFrameMs);
    const elapsedMs = cadence.elapsed();
    if (snapshot.x > previousXruns) affected.add(Math.floor(elapsedMs / 1000));
    previousXruns = snapshot.x;
    transitionMs.push({ elapsedMs, ...request, actualView:snapshot.view, visible:snapshot.valid, roundTripMs,
      js:snapshot.js, afterFrameMs:snapshot.afterFrameMs,
      xruns: snapshot.x, tick: snapshot.tick, audibleFrame: snapshot.frame, playing: snapshot.playing });
    samples.push({ elapsedMs, ...snapshot });
    if (a && cpuAfter && !later && performance.now()-a.now >= cpuAfter*1000) later=sample(session.pid);
  }
  const elapsedSec = cadence.elapsed()/1000;
  await observation?.steadyEnd();
  const b = standalone ? null : sample(session.pid);
  const after = await page.evaluate(() => {
    window.__wublProbe.pause();
    window.__clockProof.mark('drain');
    window.__wublNativeTiming?.drain();
    const st = window.__wubl.studio;
    return { xruns:st.xruns, lost:st.lostBlocks, native:st.audio.diagnostics ?? null };
  });
  await page.waitForTimeout(250);
  const probe = await page.evaluate(async () => {
    await window.__wublNativeTiming?.waitForDrain();
    return window.__wublProbe.finish();
  });
  const nativeTiming = target === 'desktop'
    ? await page.evaluate(() => window.__wublNativeTiming?.finish() ?? null)
    : { status:'unsupported', reason:'Browser runs have no CPAL callback meter.' };
  const clockProof = await page.evaluate(() => window.__clockProof.finish());
  check('mixer clocks match the requested horizon', validClockProof(clockProof,target === 'desktop',mode === 'lock' ? 40 : null), clockProof);
  const nativeTimingStatusByPhase = target === 'desktop'
    ? Object.fromEntries(['startup', 'steady', 'drain'].map(phase => [phase, nativeTimingStatus(nativeTiming?.[phase])]))
    : 'unsupported';
  const nativeTimingClean = target !== 'desktop' || ['steady','drain'].every(p => nativeTimingStatusByPhase[p] === 'clean');
  const unmasked = openCounters(clockProof,'startup');
  if (startMode === 'settled') check('startup counter window open',unmasked,clockProof.phases.startup.counters,'startup');
  check('steady and drain counter windows open',openCounters(clockProof,'steady','drain'),clockProof.phases);
  const sustainedStats = await page.evaluate(() => ({ playing: window.__wubl.playing, live: window.__wubl.live, liveLevel: window.__wubl.liveLevel,
    liveStats: window.__wubl.studio.liveStats(), peaks: window.__wubl.meters.peaks.slice(), master: window.__wubl.meters.master.slice(),
    performance: window.__wubl.studio.performanceReport, routing: window.__wubl.studio.routingDiagnostics,
    audioDiagnostics: window.__wubl.studio.audio?.diagnostics ? { ...window.__wubl.studio.audio.diagnostics } : null,
    healthLog: window.__wubl.studio.healthLog?.slice(-10) ?? [],
    devices: window.__wubl.studio.deviceInfos().map(({ instanceId:id, kind, status, track, slot, error }) =>
      ({ id, kind, status, track, slot, error })) }));
  const browserOutput = Object.fromEntries(['startup','steady','drain'].map(phase => [phase,browserOutputStatus(clockProof,phase)]));
  check('all audio devices remained streaming', streamingThroughout(setup.loaded,samples,sustainedStats.devices), statusCounts);
  check('editor actually switched between MIX and ARRANGE', new Set(editorViews).size >= 2, [...new Set(editorViews)]);
  const editor = editorSummary(transitionMs,cadence.planned);
  if (standalone) check('every planned editor switch reached the intended view', editor.complete, editor);
  check('playback remained active', sustainedStats.playing && samples.every(s => s.playing), { playing: sustainedStats.playing });
  if (elapsedSec >= setup.loopSeconds) check('the song looped naturally', loopRestarts > 0, { loopRestarts, loopSeconds: setup.loopSeconds });
  const captureFlow = trackCapture ? await page.evaluate(() => window.__captureFlow.finish()) : undefined;
  // Capture application counters before the potentially long transfer and
  // reduction of the independent consumer recording.
  Object.assign(partial,{clockProof,nativeTiming,sustained:{
    elapsedSec,probe,captureFlow,samples,transitionTimings:transitionMs,health:sustainedStats,
  }});
  await observation?.drain();
  if (stepInput) {
    captureFlow.steps = await page.evaluate(() => window.__inputSteps());
    check('three render-ahead increases requested', validInputSteps(captureFlow.steps), captureFlow.steps);
  }
  if (trackCapture) check('captured blocks reached the live sidechain intact', validCaptureFlow(captureFlow), captureFlow);
  const capture = sustainedStats.liveStats;
  check('live FIFO kept receiving input without underflow or overflow', sustainedStats.live === 'on' &&
    capture?.frames > 0 && sustainedStats.liveLevel > 0.01 && capture.underflows === 0 && capture.overflows === 0, capture);
  check('source, both sidechained vocoders, return, master chain and output produced signal',
    pathPeaks.source > 0.01 && pathPeaks.trackVocoder > 0.01 && pathPeaks.liveVocoder > 0.01 && pathPeaks.return > 0.001 && pathPeaks.masterChain > 0.001 && pathPeaks.masterOutput > 0.001, pathPeaks);
  const xruns = after.xruns - before.xruns;
  const lost = after.lost - before.lost;
  const native = target === 'desktop' ? Object.fromEntries(['callbacks','late','lost','dropped'].map(k => [k, after.native?.[k] - before.native?.[k]])) : null;
  const horizon = samples.map(s => s.horizon);
  const clean = !droppedOutput(clockProof,'steady','drain') && xruns === 0 && lost === 0 && nativeTimingClean && capture?.underflows === 0 && capture?.overflows === 0 && [probe.skipped,probe.latePcmReplies,probe.missingModuleReplies,probe.duplicateModuleReplies,probe.overdueIncomplete].every(n=>n===0)
    && !probe.route?.sinkErrors && !probe.route?.sinkWorkerFailures
    && ['xruns','lost','skipped'].every(k=>probe.drain?.[k]===0)
    && (target !== 'desktop' || ['nativeLost','late','dropped'].every(k=>probe.drain?.[k]===0))
    && (!native || (native.callbacks > 0 && native.late === 0 && native.lost === 0 && native.dropped === 0));
  const startupBase = setup.startupBefore;
  const delta = (a,b) => Number.isFinite(a) && Number.isFinite(b) && b >= a ? b-a : null;
  const startup = { xruns:delta(startupBase.xruns,before.xruns), lost:delta(startupBase.lost,before.lost), skipped:before.skipped,
    native:target === 'desktop' ? Object.fromEntries(['callbacks','late','lost','dropped'].map(k=>[k,delta(startupBase.native?.[k],before.native?.[k])])) : null };
  const startupClean = !droppedOutput(clockProof,'startup') && [startup.xruns,startup.lost,startup.skipped].every(n=>n===0) &&
    (!startup.native || (startup.native.callbacks > 0 && ['late','lost','dropped'].every(k=>startup.native[k]===0)));
  check('startup playback clean',startupClean,startup,'startup');
  check('sustained playback clean',clean,{xruns,lost,native,drain:probe.drain,skipped:probe.skipped,late:probe.latePcmReplies,missing:probe.missingModuleReplies,duplicates:probe.duplicateModuleReplies});
  if (target === 'desktop') {
    check('native callback budgets clean in startup',nativeTimingStatusByPhase.startup === 'clean',nativeTiming.startup,'startup');
    check('native callback budgets clean in steady and drain',nativeTimingClean,{ status:nativeTimingStatusByPhase, phases:nativeTiming },'native');
  }
  check('each scheduled block ran all instruments, inserts, returns and master effects', probe.expectedReplies >= 0.96 * elapsedSec * 48000 / 512
    && probe.modulesExpected === setup.loaded.length && probe.moduleSends === probe.expectedReplies * setup.loaded.length
    && !probe.missingModuleReplies && !probe.duplicateModuleReplies, { expected:probe.expectedReplies * setup.loaded.length,
      sends:probe.moduleSends, replies:probe.moduleReplies, duplicates:probe.duplicateModuleReplies });
  if (mode === 'lock') check('horizon stayed locked at 40 ms', horizon.every(h=>h===40));
  check('all scheduled tracks with notes produced signal', !probe.silentTracks.length, probe.silentTracks);
  check('UI transitions produced finite frame timings',frameMs.length > 0 && frameMs.every(n=>Number.isFinite(n) && n>=0) && uiMs.every(n=>Number.isFinite(n) && n>=0),{samples:frameMs.length});
  for (const c of pathChecks(requested,probe,sustainedStats.routing?.runtime,setup)) check(c.name,c.ok,c.detail);
  const timing = values => {
    const sorted = [...values].sort((a,b) => a - b);
    const at = q => sorted[Math.ceil(q * sorted.length) - 1] ?? null;
    return { p50: at(.5), p95: at(.95), p99: at(.99), max: sorted.at(-1) ?? null };
  };
  if (after.xruns > previousXruns) affected.add(Math.floor(elapsedSec));
  // Immediate playback can overlap the project's built-in loading grace.
  // Never infer a clean start from zeroes recorded while it was active.
  const verifiedStart = () => clean && startupClean && checks.every(c=>c.ok) ? unmasked || null : false;
  partial = {setup,liveInput:input,clockProof,browserOutput,nativeTiming,nativeTimingStatus:nativeTimingStatusByPhase,sustained:{elapsedSec,sampleCount:samples.length,xruns,startupXruns:startup.xruns,startup,lost,native,probe,cpu:a ? cpuDelta(a,b) : null,rssMiB:b?.rss ?? null,
    clean:clean && checks.filter(c=>c.phase !== 'startup').every(c=>c.ok), cleanFromStart:verifiedStart(),
    horizon:{min:Math.min(...horizon),max:Math.max(...horizon),final:horizon.at(-1)},maxPeak,pathPeaks,editorViews:[...new Set(editorViews)],loopRestarts,statusCounts,
    ...(cpuAfter && a ? {endingCpu:endingCpu(a,later,b)} : {}),
    captureFlow,liveStats:sustainedStats.liveStats,liveLevel:sustainedStats.liveLevel,affectedSeconds:[...affected],uiRoundTripMs:timing(uiMs),editorAfterFrameMs:timing(frameMs),
    editor, editorMissed:cadence.missed(), editorJsMs:timing(transitionMs.map(e => e.js)),
    editorLatenessMs:timing(transitionMs.map(e => e.latenessMs)),
    editorPresentationStatus:'unavailable',
    transitionTimings:transitionMs,samples,health:sustainedStats}};

  await page.evaluate(selectWorkloadScene);
  const source = standalone ? await layoutProof(page, spec) : { layoutHash:await layoutHash(page) };
  const exportLayoutHash = source.layoutHash;
  identity.exportSemanticLayoutHash = source.semanticLayoutHash;
  const renderExport = pass => markedExport(session,pass,active => active.evaluate(renderWorkloadScene));
  const first = await renderExport(1);
  partial.exports = {first,sourceLayoutHash:exportLayoutHash};
  const secondLayoutHash = await layoutHash(page);
  const second = await renderExport(2);
  partial.exports.second = second;
  const finalLayoutHash = await layoutHash(page);
  const exports = [first,second];
  const deterministic = matchingExports(first,second,[exportLayoutHash,secondLayoutHash,finalLayoutHash]);
  if (standalone) check('all requested scene frames match frozen WAV and PCM',
    exports.every(validMatrixExport), exports.map(({frames,requestedFrames,sha}) => ({frames,requestedFrames,sha})));
  check('two offline exports match and contain valid unclipped audio', deterministic && exports[0].channels === 2 && exports[0].rate === 48000 && exports[0].bits === 16 && exports[0].peak > 50 && exports[0].rms > 5 && exports[0].clipped === 0, {sourceLayoutHashes:[exportLayoutHash,secondLayoutHash,finalLayoutHash],renders:exports});
  check('no page errors', errors.length === 0, errors.slice(0, 5));

  const result = {
    ...identity, version, ...partial, sustained: {...partial.sustained,
      clean:clean && checks.filter(c=>c.phase !== 'startup').every(c=>c.ok),
      cleanFromStart:verifiedStart() },
    exports: { first: exports[0], second: exports[1], deterministic, sourceLayoutHash:exportLayoutHash, secondLayoutHash, finalLayoutHash, masterDb:-18 },
    checks, failures: checks.filter((c) => !c.ok), errors,
    supported: { trackSidechain: setup.vocoders[0]?.sidechain?.kind === 'track', liveSidechain: setup.vocoders[1]?.sidechain?.kind === 'live', liveInput: input.path, nativeMicrophoneCapture: 'not accessed', nativeCallbackTiming:target === 'desktop' ? 'instrumented' : 'unsupported without native callback meter', returnEffects: setup.loaded.some((d) => d.kind === 'fx-reverb' && d.status === 'streaming'), masterEffects: setup.loaded.some((d) => d.kind === 'fx-squash' && d.status === 'streaming'), editorTransitions: new Set(editorViews).size >= 2, deterministicOfflineExport: deterministic },
  };
  ledger = result;
  verifyArtifacts(identity, dist);
  console.log(JSON.stringify({arm: identity.arm, target, elapsedSec, xruns, pathPeaks, loopRestarts, liveStats: sustainedStats.liveStats,
    deterministic: result.exports.deterministic, failures: result.failures }));
  if (result.failures.length) process.exitCode = 1;
} catch (error) {
  ledger = { ...identity, version:session?.version ?? null, ...partial, failed:true,
    error:String(error?.stack ?? error), checks, failures:checks.filter(c => !c.ok), errors };
  ledger.session = await sessionStatus?.();
  throw error;
} finally {
  await closePlayback(session,observation,ledger);
  mkdirSync(dirname(outFile), {recursive:true});
  appendFileSync(outFile,JSON.stringify(ledger)+'\n');
  if (ledger.failed) process.exitCode = 1;
}
