// Playwright serializes each page function, including its local helpers, in isolation.
// Both the sweep and the correctness journey build the song through the real Studio editor.
export async function installWorkloadInput(session, target) {
  const { page } = session;
  // Exercise the real capture path without opening a microphone. The packaged helper has
  // a paced 440 Hz test input. Stub the dialog only inside a verified simulated process.
  const inputSignal = '440 Hz stereo sine at 0.5 amplitude';
  const input = { supported:true, source:inputSignal, path:target === 'desktop' ? 'simulated-rust-input' : 'synthetic-stream-capture-worklet' };
  if (target === 'desktop') {
    if (session.info?.driver !== 'simulated') throw Error('This live fixture requires the simulated native clock');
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
  return input;
}

export async function setupWorkload({ RING_TRACKS, MASTER_RING, modules, startMode, deferPlay=false }) {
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

  const began = startMode !== 'manual' && performance.now();
  installVocoders();
  const returnIndex = installBuses();
  await growWorkload();
  const editAt = startMode !== 'manual' && performance.now();
  const arrangement = arrangeScenes();
  const placed = startMode !== 'manual' && performance.now();
  await waitForDevices(moduleCount());
  const readyAt = startMode !== 'manual' && performance.now();
  if (s.playing) {
    s.togglePlay();
    await wait(100);
  }
  // The correctness journey installs its signal observers before starting transport.
  if (startMode === 'manual') return describeSetup(returnIndex, arrangement);

  async function play() {
    const pressed = performance.now();
    window.__clockProof.mark('startup');
    window.__wublNativeTiming?.begin();
    const startupBefore = watchScheduler();
    globalThis.__flowGraph?.press();
    s.togglePlay();
    await wait(1800);
    window.__clockProof.mark('steady');
    window.__wublNativeTiming?.steady();
    return { ...describeSetup(returnIndex, arrangement, startupBefore),
      setupMs: { growth:editAt-began, edits:placed-editAt, deviceWait:readyAt-placed,
        throughReady:readyAt-began, beforePlay:pressed-readyAt, throughPlay:pressed-began } };
  }
  if (startMode === 'immediate' && !deferPlay) return play();
  window.__beginWorkload = play;
}

export function selectWorkloadScene() {
  const s = window.__wubl;
  s.setSidechain(5, null); // Live is intentionally unavailable to offline renders; the track-sidechain remains real.
  if (s.playing) s.togglePlay();
  s.scene = 1;
  s.studio.disableLive();
  s.setMaster(-18); // Headroom makes byte parity useful for detecting differences in the rendered waveform.
}

export async function renderWorkloadScene(timed = true) {
  const s = window.__wubl;
  if (s.scene !== 1) throw Error('Offline source scene changed');
  // Four repeats of the longest clip plus a two-second tail, independently
  // reconstructed from the project before requesting the complete export.
  const ticks = 4 * Math.max(...s.project.tracks.map(track => track.slots[1]?.lengthTicks ?? 0));
  const requestedFrames = Math.floor(ticks * 48000 * 60 / (s.project.bpm * 960)) + 96000;
  const now = () => timed ? performance.now() : 0;
  const started = now();
  const blob = await s.exportScenes('scene');
  const returned = now();
  if (!blob) throw new Error('offline export returned no WAV');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const copied = now();
  const hash = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
    n => n.toString(16).padStart(2, '0')).join('');
  const sha = await hash(bytes);
  const hashed = now();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function header() {
    const tag = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
    if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || tag(36) !== 'data') {
      throw new Error('invalid WAV header');
    }
    const channels = view.getUint16(22, true), rate = view.getUint32(24, true), bits = view.getUint16(34, true);
    if (view.getUint32(16, true) !== 16 || view.getUint16(20, true) !== 1 || channels !== 2 || bits !== 16 ||
        rate !== 48000 || view.getUint32(28, true) !== 192000 || view.getUint16(32, true) !== 4) {
      throw new Error('unexpected WAV format');
    }
    return { channels, rate, bits };
  }
  const { channels, rate, bits } = header();
  const frames = (bytes.length - 44) / 4;
  const complete = Number.isSafeInteger(frames) && ticks > 0 && frames === requestedFrames &&
    view.getUint32(4, true) === bytes.length - 8 && view.getUint32(40, true) === frames * 4;
  let peak = 0, energy = 0, count = 0, clipped = 0;
  for (let i = 44; i + 1 < bytes.length; i += 2) {
    const v = Math.abs(view.getInt16(i, true));
    peak = Math.max(peak, v);
    if (v >= 32767) clipped++;
    energy += v * v;
    count++;
  }
  const scanned = now();
  const pcmSha256 = await hash(bytes.subarray(44));
  return { sha, bytes: bytes.length, channels, rate, bits, peak, rms: count ? Math.sqrt(energy / count) : 0,
    samples: count, clipped, complete, frames, requestedFrames, pcmSha256,
    ...(timed ? { productMs:returned - started, elapsedMs:scanned - started, bytesMs:copied - returned,
      digestMs:hashed - copied, scanMs:scanned - hashed, pcmDigestMs:now() - scanned } : {}) };
}
