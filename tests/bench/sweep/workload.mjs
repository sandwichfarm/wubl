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
import { matchingExports, pathChecks, streamingThroughout } from './workload-checks.mjs';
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
if (!['immediate','settled'].includes(startMode)) throw Error('WORKLOAD_START must be immediate or settled');
if (!Number.isInteger(modules) || modules < 0 || modules > 128) throw Error('WORKLOAD_MODULES must be 0..128');
if (!Number.isFinite(throttle) || throttle < 1 || !['adaptive','lock'].includes(mode)) throw Error('Invalid mode or throttle');
const editorAudit = process.env.EDITOR_AUDIT;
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
let session, sessionStatus;
let ledger;
let partial;
let ledgerWritten = false;
const errors = [];
const checks = [];
try {
  if (target === 'desktop' && (!helperHash || nativeBuildHash !== buildHash)) throw Error('A packaged helper and a matching studio DIST are required');
  session = target === 'desktop'
    ? await launchDesktop('desktop', {throttle:1})
    : await launch({ dist, channel: process.env.CHANNEL, query });
  const { page, close, version } = session;
  sessionStatus = watchSession(session);
  const check = (name, ok, detail, phase = 'sustained') => { checks.push({ name, ok: !!ok, detail: detail ?? null, phase }); };
  page.on('pageerror', (e) => errors.push(String(e)));
  identity.driver = session.info?.driver ?? 'muted-web';
  if (target === 'desktop') await starter(page);
  else await ready(page, 7);
  if (editorAudit) await inspectEditors(page,editorAudit);
  await page.evaluate(prepareStartupProbe);
  await page.evaluate(installClockProof,mode === 'lock' ? 40 : null);
  // The helper is deliberately optional in browser runs, which have no CPAL callback meter.
  if (target === 'desktop') await page.evaluate(installNativeTiming);

  // Exercise the real capture path without opening a microphone. The packaged helper has
  // a paced 440 Hz test input. Stub the dialog only inside a verified simulated process.
  const inputSignal = '440 Hz stereo sine at 0.5 amplitude';
  const input = { supported:true, source:inputSignal, path:target === 'desktop' ? 'simulated-rust-input' : 'synthetic-stream-capture-worklet' };
  if (target === 'desktop') {
    if (identity.driver !== 'simulated') throw Error('This live fixture requires the simulated native clock');
    await session.app.evaluate(({ dialog, systemPreferences }) => {
      if (process.env.WUBL_TEST_CLOCK !== '1' || process.env.WUBL_TEST_HIDDEN !== '1') throw Error('Unexpected native session');
      dialog.showMessageBox = async () => ({ response:1, checkboxChecked:false });
      systemPreferences.askForMediaAccess = async () => true;
    });
  } else {
    await page.evaluate(() => {
      const ctx = window.__wubl.studio.audio.ctx;
      const tone = ctx.createOscillator(), gain = ctx.createGain(), sink = ctx.createMediaStreamDestination();
      tone.frequency.value = 440;
      gain.gain.value = 0.5;
      tone.connect(gain).connect(sink);
      tone.start();
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => sink.stream });
    });
  }

  if (throttle > 1) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate:throttle });
  }
  let setup = await page.evaluate(async ({ RING_TRACKS, MASTER_RING, modules, startMode }) => {
    const s = window.__wubl;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const barTicks = 3840;
    const notes = [48, 55, 60, 64].map(pitch => ({ tick:0, dur:barTicks * 2 - 10, pitch, vel:.9 }));
    const trackVocoder = 4, liveVocoder = 5;

    function installVocoders() {
      s.usePreset('ARRANGE');
      for (const track of [trackVocoder, liveVocoder]) {
        s.addDevice('op1-vocoder', track);
        s.createClip(track, 1, 2);
        s.setClipNotes(track, 1, () => notes);
        s.setParam(s.project.tracks[track].instrument.id, 'mix', 99);
      }
      for (const track of [1, 2, 3]) s.setClip(track, 1, null);
      s.setSidechain(trackVocoder, 0);
      s.setSidechain(liveVocoder, 'live');
    }
    function installBuses() {
      const returnIndex = s.addReturn();
      if (returnIndex !== null) {
        s.addModuleAt('fx-reverb', { track:RING_TRACKS + returnIndex, slot:0 });
        s.setSend(0, returnIndex, { db:-9 });
        s.setSend(2, returnIndex, { db:-12, pre:true });
      }
      s.addModuleAt('fx-squash', { track:MASTER_RING, slot:0 });
      return returnIndex;
    }
    const moduleCount = () => s.project.tracks.reduce((count, track) => count + Number(!!track.instrument) + track.effects.length, 0)
      + (s.project.returns ?? []).reduce((count, bus) => count + bus.effects.length, 0) + (s.project.masterEffects?.length ?? 0);
    async function growWorkload() {
      if (modules && moduleCount() > modules) throw Error('Target smaller than the workload');
      for (let attempt = 0; moduleCount() < modules && attempt < 128; attempt++) {
        const remaining = modules - moduleCount(), track = attempt % 4, source = s.project.tracks[track];
        if (s.project.tracks.length < RING_TRACKS && source.instrument && 1 + source.effects.length <= remaining) {
          s.dropTrack(track, s.project.tracks.length, true);
        } else {
          const insert = s.project.tracks.findIndex(item => item.instrument && item.effects.length < 8);
          if (insert < 0) break;
          s.addDevice('fx-saturate', insert);
        }
        await wait(30);
      }
      if (modules && moduleCount() !== modules) throw Error('Could not build requested workload');
    }
    function arrangeScenes() {
      const rows = Array.from({ length:8 }, (_, i) => i).filter(row => s.project.tracks.some(track => track.slots[row]));
      for (const row of rows.filter(scene => scene !== 1)) for (const track of [trackVocoder, liveVocoder]) {
        s.createClip(track, row, 2);
        s.setClipNotes(track, row, () => notes);
      }
      let end = 0;
      for (let pass = 0; pass < 2; pass++) for (const row of rows) {
        const bars = Math.max(2, s.sceneBars(row) * 2);
        s.placeScene(row, end, bars);
        end += bars * barTicks;
      }
      s.setLoop(() => ({ startTick:0, endTick:end, on:true }));
      s.seek(0);
      return { rows, end };
    }
    async function waitForDevices(expected) {
      const deadline = performance.now() + 30000;
      const ready = () => s.devices.length === expected && s.devices.every(device => device.status === 'streaming');
      while (!ready() && performance.now() < deadline) await wait(50);
      if (!ready()) throw Error('Workload modules did not become ready');
    }
    function watchScheduler() {
      const st = s.studio;
      window.__watchPlaybackStart();
      return { xruns:st.xruns, lost:st.lostBlocks, native:st.audio.diagnostics && {...st.audio.diagnostics} };
    }
    function describeSetup(returnIndex, arrangement, startupBefore) {
      const refs = [
        ...s.project.tracks.flatMap(track => [track.instrument, ...track.effects].filter(Boolean)),
        ...(s.project.returns ?? []).flatMap(bus => bus.effects ?? []),
        ...(s.project.master?.effects ?? s.project.masterEffects ?? []),
      ];
      const loaded = refs.map(ref => {
        const device = s.devices.find(item => item.instanceId === ref.id);
        return { id:ref.id, kind:ref.kind, status:device?.status ?? 'missing', track:device?.track ?? null, slot:device?.slot ?? null };
      });
      const vocoders = [trackVocoder, liveVocoder].map(track => ({
        track, id:s.project.tracks[track].instrument.id, sidechain:s.sidechainOf(track),
        hello:s.devices.find(device => device.instanceId === s.project.tracks[track].instrument.id)?.hello,
      }));
      const regionCount = s.arrangement.lanes.reduce((count, lane) => count + lane.length, 0);
      return { trackVocoder, liveVocoder, returnIndex,
        returnRing:returnIndex === null ? null : RING_TRACKS + returnIndex, masterRing:MASTER_RING,
        sends:returnIndex === null ? [] : [s.project.tracks[0].sends?.[returnIndex], s.project.tracks[2].sends?.[returnIndex]],
        vocoders, loaded, trackCount:s.project.tracks.length, returns:s.project.returns?.length ?? 0,
        sceneRows:arrangement.rows, timelineTicks:arrangement.end,
        loopSeconds:arrangement.end / 960 * 60 / s.project.bpm, regionCount,
        loop:s.arrangement.loop, startupBefore };
    }

    installVocoders();
    const returnIndex = installBuses();
    await growWorkload();
    const editAt = performance.now();
    const arrangement = arrangeScenes();
    const placed = performance.now();
    await waitForDevices(moduleCount());
    const readyAt = performance.now();
    if (s.playing) {
      s.togglePlay();
      await wait(100);
    }
    async function play() {
      const pressed = performance.now();
      window.__clockProof.mark('startup');
      window.__wublNativeTiming?.begin();
      const startupBefore = watchScheduler();
      s.togglePlay();
      await wait(1800);
      window.__clockProof.mark('steady');
      window.__wublNativeTiming?.steady();
      return { ...describeSetup(returnIndex, arrangement, startupBefore),
        setupMs: { edits:placed-editAt, deviceWait:readyAt-placed, beforePlay:pressed-readyAt } };
    }
    if (startMode === 'immediate') return play();
    window.__beginWorkload = play;
  }, { RING_TRACKS, MASTER_RING, modules, startMode });
  if (startMode === 'settled') {
    await awaitOpenCounters(page);
    setup = await page.evaluate(() => window.__beginWorkload());
  }
  const standalone = process.env.FLOW_MATRIX === '1';
  const spec = { arm:identity.arm, fixture:'workload', count:modules };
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
  const a = sample(session.pid);
  let later;
  const editorViews = [];
  let editorIndex = 0, loopRestarts = 0, previousTick = null;
  const editorModes = ['MIX', 'ARRANGE'];
  const start = Date.now();
  let maxPeak = 0;
  const uiMs = [], samples = [], transitionMs = [], frameMs = [];
  const affected = new Set();
  let previousXruns = before.xruns;
  const pathPeaks = { source: 0, trackVocoder: 0, liveVocoder: 0, return: 0, masterChain: 0, masterOutput: 0 };
  const statusCounts = {};
  while (Date.now() - start < duration * 1000) {
    const mode = editorModes[editorIndex++ % editorModes.length];
    const begin = performance.now();
    const snapshot = await page.evaluate(async ({ mode, returnRing, masterRing }) => {
      const s = window.__wubl;
      const start = performance.now();
      s.usePreset(mode);
      let js;
      if (window.__validEditor) {
        await Promise.resolve();
        js = performance.now() - start;
      }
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
      const audit = window.__validEditor ? {js,valid:window.__validEditor(mode)} : undefined;
      return { ...audit, afterFrameMs, playing:s.playing, ...transportState(),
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
    if (snapshot.x > previousXruns) affected.add(Math.floor((Date.now() - start) / 1000));
    previousXruns = snapshot.x;
    transitionMs.push({ elapsedMs: Date.now() - start, mode, actualView: snapshot.view, roundTripMs,
      xruns: snapshot.x, tick: snapshot.tick, audibleFrame: snapshot.frame, playing: snapshot.playing });
    samples.push({ elapsedMs: Date.now() - start, ...snapshot });
    if (cpuAfter && !later && performance.now()-a.now >= cpuAfter*1000) later=sample(session.pid);
    await page.waitForTimeout(Math.max(0, 250 - (performance.now() - begin)));
  }
  const b = sample(session.pid);
  const elapsedSec = (Date.now() - start) / 1000;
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
  check('playback remained active', sustainedStats.playing && samples.every(s => s.playing), { playing: sustainedStats.playing });
  if (elapsedSec >= setup.loopSeconds) check('the song looped naturally', loopRestarts > 0, { loopRestarts, loopSeconds: setup.loopSeconds });
  const captureFlow = trackCapture ? await page.evaluate(() => window.__captureFlow.finish()) : undefined;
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
  partial = {setup,liveInput:input,clockProof,browserOutput,nativeTiming,nativeTimingStatus:nativeTimingStatusByPhase,sustained:{elapsedSec,sampleCount:samples.length,xruns,startupXruns:startup.xruns,startup,lost,native,probe,cpu:cpuDelta(a,b),rssMiB:b.rss,
    clean:clean && checks.filter(c=>c.phase !== 'startup').every(c=>c.ok), cleanFromStart:verifiedStart(),
    horizon:{min:Math.min(...horizon),max:Math.max(...horizon),final:horizon.at(-1)},maxPeak,pathPeaks,editorViews:[...new Set(editorViews)],loopRestarts,statusCounts,
    ...(cpuAfter ? {endingCpu:endingCpu(a,later,b)} : {}),
    captureFlow,liveStats:sustainedStats.liveStats,liveLevel:sustainedStats.liveLevel,affectedSeconds:[...affected],uiRoundTripMs:timing(uiMs),editorAfterFrameMs:timing(frameMs),
    transitionTimings:transitionMs,samples,health:sustainedStats}};

  await page.evaluate(() => {
    const s = window.__wubl;
    s.setSidechain(5, null); // Live is intentionally unavailable to offline renders; the track-sidechain remains real.
    if (s.playing) s.togglePlay();
    s.scene = 1;
    s.studio.disableLive();
    s.setMaster(-18); // Headroom makes byte parity useful for detecting differences in the rendered waveform.
  });
  const source = standalone ? await layoutProof(page, spec) : { layoutHash:await layoutHash(page) };
  const exportLayoutHash = source.layoutHash;
  identity.exportSemanticLayoutHash = source.semanticLayoutHash;
  const renderExport = () => page.evaluate(async () => {
    const s = window.__wubl;
      if (s.scene !== 1) throw Error('Offline source scene changed');
      const started = performance.now();
      const blob = await s.exportScenes('scene');
      if (!blob) throw new Error('offline export returned no WAV');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) => n.toString(16).padStart(2, '0')).join('');
      if (String.fromCharCode(...bytes.slice(0, 4)) !== 'RIFF' || String.fromCharCode(...bytes.slice(8, 12)) !== 'WAVE') throw new Error('invalid WAV header');
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const channels = view.getUint16(22, true), rate = view.getUint32(24, true), bits = view.getUint16(34, true);
      let peak = 0, energy = 0, count = 0, clipped = 0;
      for (let i = 44; i + 1 < bytes.length; i += bits / 8) { const v = Math.abs(view.getInt16(i, true)); peak = Math.max(peak, v); if(v >= 32767) clipped++; energy += v * v; count++; }
      return { sha, bytes: bytes.length, channels, rate, bits, peak, rms: count ? Math.sqrt(energy / count) : 0,
        samples: count, clipped, elapsedMs: performance.now() - started };
  });
  const first = await renderExport();
  partial.exports = {first,sourceLayoutHash:exportLayoutHash};
  const secondLayoutHash = await layoutHash(page);
  const second = await renderExport();
  const finalLayoutHash = await layoutHash(page);
  const exports = [first,second];
  const deterministic = matchingExports(first,second,[exportLayoutHash,secondLayoutHash,finalLayoutHash]);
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
  mkdirSync(dirname(outFile), { recursive: true }); appendFileSync(outFile, JSON.stringify(result) + '\n');
  ledgerWritten = true;
  console.log(JSON.stringify({arm: identity.arm, target, elapsedSec, xruns, pathPeaks, loopRestarts, liveStats: sustainedStats.liveStats,
    deterministic: result.exports.deterministic, failures: result.failures }));
  await close();
  if (result.failures.length) process.exitCode = 1;
} catch (error) {
  if (ledger) ledger.errors.push(String(error));
  if (!ledgerWritten) {
    mkdirSync(dirname(outFile), { recursive: true });
    appendFileSync(outFile, JSON.stringify({ ...identity, version: session?.version ?? null, ...partial, failed: true, session:await sessionStatus?.(),
      error: String(error?.stack ?? error), checks, failures: checks.filter((c) => !c.ok), errors }) + '\n');
  }
  await session?.close?.().catch(() => { /* Preserve the original workload error. */ });
  throw error;
}
