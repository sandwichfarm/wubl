<script lang="ts">
  /**
   * RECORD (centre view 5): record a take from the live input and see it happen. The input meter and scope run as
   * soon as the view is open; where the take lands is decided (and shown) before it records; a count-in, a start
   * mode and a fixed length are picked here. After a take it is reviewed: trimmed, played, opened in WAVE, sliced,
   * discarded or recorded again. Nothing records until REC (or ENTER).
   */
  import { liveControl } from './live-control.ts';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { settings } from '../settings/live.svelte.ts';
  import { SCENES, TICKS_PER_BAR, PPQ, SAMPLE_RATE as STORE_RATE, type AudioClip } from '@wubl/engine';
  import { findClip } from '../audio-clips.ts';
  import { SAMPLE_RATE } from '../audio/studio.ts';
  import { peaksOf, pickSample } from './audio-ui.ts';
  import { inputLabel } from '../audio/output.ts';
  import { inputProblem } from '../audio/input-problem.ts';
  import type { Store } from '../state.svelte.ts';

  let { store }: { store: Store } = $props();

  const setup = $derived(store.recordSetup);
  const set = (patch: Partial<typeof setup>) => { store.recordSetup = { ...store.recordSetup, ...patch }; };
  const target = $derived(store.take ? null : store.takeTarget(setup.track ?? undefined, setup.slot ?? undefined));
  const recDisabled = $derived(!store.liveRender && (store.live !== 'on' || !target?.ok));
  const inputStatus = $derived(store.live !== 'on' ? 'NO INPUT' : store.liveRender ? 'INPUT ON' : 'READY');
  const intoTrack = $derived(setup.track ?? store.armed ?? store.track);
  const take = $derived(store.take);
  const review = $derived(store.reviewTake ? findClip(store.project, store.reviewTake) : null);
  const native = $derived(store.studio.audio.native);
  const pickInput = $derived(store.studio.audio.pickInput);
  const canMonitor = $derived(store.studio.audio.canMonitor);
  const problem = $derived(store.live === 'denied' ? inputProblem(store.liveErrorName, store.liveError, { native, userAgent: navigator.userAgent }) : null);

  // ---------------------------------------------------------------- input devices

  let devices = $state.raw<{ id: string; label: string }[]>([]);
  let device = $state<string | null>(null);
  let monitor = $state(false);
  onMount(() => { device = store.studio.inputDevice; monitor = store.studio.monitoring; });
  async function listDevices() {
    if (pickInput) devices = (await store.studio.soundDevices()).inputs.map((d) => ({ id: d.id, label: inputLabel(d) }));
  }
  // The desktop app lists them at once; a browser names them only once the microphone is allowed.
  $effect(() => { if (store.live === 'on' || native) untrack(() => void listDevices()); });
  // Through the settings, so the choice is kept for next time (settings/sections/audio.ts).
  function pickDevice(id: string) { device = id || null; settings.set('audio.input', device); }
  function setMonitor(on: boolean) { monitor = on; settings.set('audio.monitoring', on); }

  onMount(() => { if (!store.liveRender && store.live === 'off') void store.armLive(); });
  onDestroy(() => store.leftRecord());

  // ---------------------------------------------------------------- keys

  $effect(() => {
    store.keyHandlers.centre = (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        if (store.take || !store.renderBlocks()) void store.recordFromView();
        return true;
      }
      if (e.key === 'Escape' && store.take) { store.cancelTake(); return true; }
      return false;
    };
    return () => { delete store.keyHandlers.centre; };
  });

  // ---------------------------------------------------------------- input level and audio clock

  const level = $derived(store.liveLevel);
  let now = $state(0);
  let raf = 0;
  const dbOf = (x: number) => (x <= 0.00001 ? '-∞' : (20 * Math.log10(x)).toFixed(0));
  const mss = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
  const framesPerBar = () => (SAMPLE_RATE * 60 * TICKS_PER_BAR) / (store.project.bpm * PPQ);
  const beatsPerBar = $derived(TICKS_PER_BAR / PPQ);

  // ---------------------------------------------------------------- canvas

  let box = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  let peaks = $state.raw<Float32Array | null>(null);
  let sampleFrames = $state(0);
  $effect(() => {
    const el = box;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { w = Math.floor(e!.contentRect.width); h = Math.floor(e!.contentRect.height); });
    ro.observe(el);
    return () => ro.disconnect();
  });
  $effect(() => {
    const id = review?.clip.audio?.sample;
    peaks = null;
    if (!id) return;
    void peaksOf(id).then((p) => { if (review?.clip.audio?.sample === id) peaks = p; });
    sampleFrames = store.samples.find((x) => x.id === id)?.frames ?? 0;
  });

  type Review = {
    data: Float32Array; clip: AudioClip; total: number;
    width: number; height: number; dpr: number; head: number | null;
    strip?: CanvasRenderingContext2D; left?: number;
  };
  let saved: Review | undefined;

  function background(g: CanvasRenderingContext2D, dpr: number) {
    // Cover the far edge, including a partially scaled last device pixel.
    g.resetTransform();
    g.fillStyle = '#0A0A0C';
    g.fillRect(0, 0, g.canvas.width, g.canvas.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#22222A';
    g.fillRect(0, h / 2, w, 1);
  }

  function waveform(g: CanvasRenderingContext2D, data: Float32Array, gain: number, x0: number, x1: number) {
    const np = data.length >> 1, scale = Math.pow(10, gain / 20);
    const mid = h / 2, amp = mid - 10;
    for (let x = 0; x < w; x += 2) {
      const b0 = Math.floor((x / w) * np), b1 = Math.max(b0 + 1, Math.floor(((x + 2) / w) * np));
      let v = 0;
      for (let b = b0; b < b1 && b < np; b++) v = Math.max(v, -data[b * 2]!, data[b * 2 + 1]!);
      const y = Math.min(1, Math.sqrt(v * scale)) * amp;
      g.fillStyle = x >= x0 && x < x1 ? '#EDEDF0' : '#3A3A44';
      g.fillRect(x, mid - y, 1, Math.max(1, 2 * y));
    }
    g.fillStyle = 'rgba(0,0,0,.45)';
    g.fillRect(0, 0, x0, h);
    g.fillRect(x1, 0, w - x1, h);
    g.fillStyle = '#FF6B1A';
    g.fillRect(x0 - 1, 0, 3, h);
    g.fillRect(x1 - 2, 0, 3, h);
  }

  // Back up only the pixels beneath the playhead. Repainting individual
  // waveform bars inside a clip can change antialiasing at fractional zoom.
  function paintHead(g: CanvasRenderingContext2D, view: Review, head: number) {
    const dpr = view.dpr;
    if (!view.strip) {
      const strip = document.createElement('canvas');
      strip.width = Math.ceil(2 * dpr) + 3;
      strip.height = g.canvas.height;
      view.strip = strip.getContext('2d') ?? undefined;
      strip.addEventListener('contextrestored', () => { if (saved === view) saved = undefined; });
    }
    const copy = view.strip;
    if (copy && !copy.isContextLost?.()) {
      const left = Math.max(0, Math.floor(head * dpr) - 1);
      const { width, height } = copy.canvas;
      copy.drawImage(g.canvas, left, 0, width, height, 0, 0, width, height);
      view.left = left;
    } else saved = undefined;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#1FD18A';
    g.fillRect(head, 0, 2, h);
  }

  function drawReview(g: CanvasRenderingContext2D, dpr: number, data: Float32Array, clip: AudioClip, at: number | null) {
    const total = Math.max(sampleFrames, clip.start + clip.frames, 1);
    const x0 = (clip.start / total) * w, x1 = ((clip.start + clip.frames) / total) * w;
    const fx = at === null ? x1 : x0 + (at / clip.frames) * (x1 - x0);
    const head = fx < x1 ? fx : null;
    if (saved && saved.data === data && saved.clip === clip && saved.total === total &&
        saved.dpr === dpr && saved.width === w && saved.height === h && !saved.strip?.isContextLost?.()) {
      if (saved.head === head) return;
      if (saved.head !== null && saved.strip && saved.left !== undefined) {
        g.resetTransform();
        g.drawImage(saved.strip.canvas, saved.left, 0);
      }
    } else {
      background(g, dpr);
      waveform(g, data, clip.gain, x0, x1);
      saved = { data, clip, total, width:w, height:h, dpr, head };
    }
    saved.head = head;
    if (head !== null) paintHead(g, saved, head);
  }

  function draw() {
    const cv = canvas;
    if (!cv || !w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr)) cv.width = Math.round(w * dpr);
    if (cv.height !== Math.round(h * dpr)) cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    if (!store.take && review && peaks && review.clip.audio) {
      const st = store.studio.scheduler.trackAt(review.track, store.frame);
      const local = st.slot === review.slot ? Math.max(0, (store.studio.scheduler.tickAtFrame(store.frame) ?? 0) - st.startTick) : null;
      const at = local === null ? null : (local / PPQ) * (60 / store.project.bpm) * STORE_RATE;
      drawReview(g, dpr, peaks, review.clip.audio, at);
      return;
    }
    saved = undefined;
    background(g, dpr);
    const mid = h / 2;
    const amp = h / 2 - 10;
    const bar = (x: number, v: number, c: string, bw = 2) => { const y = Math.min(1, Math.sqrt(v)) * amp; g.fillStyle = c; g.fillRect(x, mid - y, bw, Math.max(1, 2 * y)); };
    const t = store.take;
    if (t && t.phase !== 'waiting') {
      // The take growing over its bars: a fixed length fills the width; an open one shows at least four bars.
      const p = store.takePeaks();
      const fpb = framesPerBar();
      const span = t.bars ? t.bars * fpb : Math.max(4 * fpb, (p.length + 64) * 512);
      const step = 3;
      const n = Math.floor(w / step);
      g.font = '700 9px "JetBrains Mono", monospace';
      g.textBaseline = 'top';
      if (t.mode === 'song') for (let b = 0; b * fpb <= span; b++) { const x = Math.round((b * fpb / span) * w); g.fillStyle = '#2A2A32'; g.fillRect(x, 0, 1, h); g.fillStyle = '#9A9AA6'; g.fillText(String(b + 1), x + 4, 4); }
      for (let i = 0; i < n; i++) {
        const a = Math.floor(((i * step) / w) * (span / 512)), b = Math.floor((((i + 1) * step) / w) * (span / 512));
        if (a >= p.length) break;
        let v = 0;
        for (let k = a; k < Math.min(b + 1, p.length); k++) v = Math.max(v, p[k]!);
        bar(i * step, v, '#FF3DA8');
      }
      const x = Math.min(w - 2, ((p.length * 512) / span) * w);
      g.fillStyle = '#FF3DA8';
      g.fillRect(x, 0, 2, h);
      return;
    }
    // The input as it is now: the last few seconds, newest at the right.
    const sc = store.studio.scope;
    const at = store.studio.scopeAt;
    const step = 3;
    const n = Math.min(sc.length, Math.floor(w / step));
    for (let i = 0; i < n; i++) bar(w - (n - i) * step, sc[(at - n + i + sc.length * 2) % sc.length]!, store.live === 'on' ? '#5A5A66' : '#2A2A32');
  }

  onMount(() => {
    const scope = canvas;
    const refresh = () => { saved = undefined; };
    scope?.addEventListener('contextrestored', refresh);
    let lastDraw = 0;
    const loop = (time: number) => {
      raf = requestAnimationFrame(loop);
      if (time - lastDraw < 1000 / (store.performance?.fps ?? 60) - 1) return;
      lastDraw = time;
      now = store.studio.audio.position();
      draw();
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      scope?.removeEventListener('contextrestored', refresh);
    };
  });

  // ---------------------------------------------------------------- trim handles (review)

  function trimDown(e: PointerEvent) {
    const a = review?.clip.audio;
    if (!review || !a || !box) return;
    const r = box.getBoundingClientRect();
    const total = Math.max(sampleFrames, a.start + a.frames, 1);
    const fx = (x: number) => Math.round(((x - r.left) / r.width) * total);
    const at = fx(e.clientX);
    const edge = Math.abs(at - a.start) < Math.abs(at - (a.start + a.frames)) ? 'start' : 'end';
    const near = Math.min(Math.abs(at - a.start), Math.abs(at - (a.start + a.frames))) / total * r.width;
    if (near > 14) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const { track, slot } = review;
    const end0 = a.start + a.frames;
    const move = (ev: PointerEvent) => {
      const f = Math.max(0, Math.min(total, fx(ev.clientX)));
      if (edge === 'start') { const s = Math.min(f, end0 - 480); store.setAudio(track, slot, { start: s, frames: end0 - s }, 'rec-trim'); }
      else store.setAudio(track, slot, { frames: Math.max(480, f - a.start) }, 'rec-trim');
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  // ---------------------------------------------------------------- review actions

  const playing = $derived(review ? store.studio.scheduler.trackAt(review.track, store.frame).slot === review.slot && store.playing : false);
  function play() {
    if (!review) return;
    if (playing) store.stopTrack(review.track);
    else store.launch(review.track, review.slot);
  }
  function openWave() {
    if (!review) return;
    store.select({ track: review.track, scene: review.slot });
    store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: 'wave' } }));
  }
  async function slice() {
    if (!review) return;
    const r = await store.sliceClip(review.track, review.slot, 'transients');
    if (r.ok) { store.select({ track: review.track, scene: review.slot }); store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: 'steps' } })); }
  }

  const countLeft = $derived(take && take.phase === 'waiting' ? Math.max(0, take.startFrame - now) : 0);
  const beatsLeft = $derived(Math.ceil(countLeft / (framesPerBar() / beatsPerBar)));
  const trackName = (i: number) => store.project.tracks[i]?.name ?? String(i + 1);
  const takeOf = (id: string) => findClip(store.project, id);
</script>

<div class="rec" data-record-view>
  <div class="bar">
    <span class="grp"><span class="lab">INPUT</span>
      {#if pickInput && devices.length}
        <select data-record-device value={device ?? ''} onchange={(e) => pickDevice((e.currentTarget as HTMLSelectElement).value)}>
          <option value="">Default input</option>
          {#each devices as d (d.id)}<option value={d.id}>{d.label}</option>{/each}
        </select>
      {:else}<span class="sel" title={native ? 'The desktop app records from the system default input' : 'Allow the microphone to choose an input'}>{native ? 'System default' : 'Default input'}</span>{/if}
    </span>
    <span class="chs" title="Takes are recorded in mono"><span class="on">MONO</span></span>
    <span class="grp" data-record-live={store.live}>
      <span class="lab" class:ok={store.live === 'on'} class:ask={store.live === 'pending'} class:bad={store.live === 'denied'}>● {store.live === 'on' ? 'LIVE' : store.live === 'pending' ? 'ASKING' : store.live === 'denied' ? 'BLOCKED' : 'OFF'}</span>
      <span class="meter" aria-label="Input level"><i style:width="{Math.min(100, Math.sqrt(level) * 100)}%"></i></span>
      <span class="db">{store.live === 'on' ? `${dbOf(level)} dB` : '—'}</span>
    </span>
    <span class="grp"><span class="lab">MONITOR</span>
      <span class="chs" title={canMonitor ? 'Hear the input through the outputs (use headphones)' : 'Monitoring is not available in the desktop app yet'}>
        <button class:on={!monitor} disabled={!canMonitor} onclick={() => setMonitor(false)}>OFF</button><button class:on={monitor} disabled={!canMonitor} data-record-monitor onclick={() => setMonitor(true)}>ON</button>
      </span>
    </span>
  </div>

  <div class="bar">
    <span class="grp"><span class="lab">INTO</span>
      <select data-record-into value={String(intoTrack)} disabled={!!take} onchange={(e) => set({ track: Number((e.currentTarget as HTMLSelectElement).value), slot: null })}>
        {#each store.project.tracks as t, i (t.id)}<option value={String(i)}>{i + 1} {t.name}</option>{/each}
      </select>
      <select data-record-slot value={String(target?.ok ? target.slot : setup.slot ?? store.scene)} disabled={!!take} onchange={(e) => set({ slot: Number((e.currentTarget as HTMLSelectElement).value) })}>
        {#each Array.from({ length: SCENES }, (_, r) => r) as r (r)}<option value={String(r)}>slot {r + 1}</option>{/each}
      </select>
    </span>
    <span class="into" data-record-target={target?.ok ? `${target.track}:${target.slot}` : take ? `${take.track}:${take.slot}` : ''}>
      {#if take}recording into <b>{trackName(take.track)}</b> slot {take.slot + 1}
      {:else if target?.ok}→ <b>{trackName(target.track)}</b>{target.track !== intoTrack && trackName(target.track) !== String(target.track + 1) ? ` (track ${target.track + 1})` : ''} slot {target.slot + 1}{target.why ? ` · ${target.why}` : ''}
      {:else if target}<span class="bad">{target.reason}</span>{/if}
    </span>
    <span class="grow"></span>
    <span class="grp"><span class="lab">START</span><span class="chs">
      <button class:on={setup.start === 'now'} disabled={!!take} title="Record at once; the song is left as it is" onclick={() => set({ start: 'now' })}>NOW</button><button class:on={setup.start === 'song'} disabled={!!take} title="Record from the next launch quantum, in time with the song (starts it when stopped)" onclick={() => set({ start: 'song' })}>WITH SONG</button>
    </span></span>
    <span class="grp"><span class="lab">COUNT-IN</span><span class="chs" title={setup.start === 'now' ? 'Count-in plays with the song: pick WITH SONG' : 'Bars the metronome clicks before recording starts (kept in SETTINGS › Audio)'}>
      <button class:on={setup.countIn === 0 || setup.start === 'now'} disabled={!!take || setup.start === 'now'} onclick={() => set({ countIn: 0 })}>OFF</button><button class:on={setup.countIn === 1 && setup.start === 'song'} disabled={!!take || setup.start === 'now'} data-record-countin onclick={() => set({ countIn: 1 })}>1 BAR</button>{#each [2, 4] as n (n)}<button class:on={setup.countIn === n && setup.start === 'song'} disabled={!!take || setup.start === 'now'} data-record-countin-bars={n} onclick={() => set({ countIn: n })}>{n}</button>{/each}
    </span></span>
    <span class="grp"><span class="lab">LENGTH</span><span class="chs" title="Stop by itself after this many bars, or OPEN: until you stop">
      {#each [null, 1, 2, 4, 8] as b (b)}<button class:on={setup.bars === b} disabled={!!take} data-record-bars={b ?? 'open'} onclick={() => set({ bars: b })}>{b ?? 'OPEN'}</button>{/each}
    </span></span>
  </div>

  <div class="stage">
    <div class="scope" role="presentation" bind:this={box} onpointerdown={trimDown} class:trim={!take && !!review}>
      <canvas bind:this={canvas} style:width="{w}px" style:height="{h}px"></canvas>
      {#if store.live === 'pending' && !take}
        <div class="card" data-record-card="asking"><h3>ALLOW THE MICROPHONE</h3><p>{native ? 'wubl is asking to use the microphone. Answer its dialog (the system may ask too).' : 'The browser is asking whether wubl may use your microphone. Answer its prompt near the address bar.'} Nothing is recorded until you press REC.</p><div class="row"><span class="btn ghost">{native ? 'WAITING FOR YOUR ANSWER…' : 'WAITING FOR THE BROWSER…'}</span></div></div>
      {:else if problem && !take}
        <div class="card blocked" data-record-card={problem.kind}><h3>{problem.title}</h3>
          <p>{problem.body}</p>
          <p>{problem.fix}</p>
          {#if problem.detail}<p class="small" data-record-error>{problem.detail}</p>{/if}
          <div class="row"><button class="btn hot" data-record-retry {...liveControl(store)} onclick={() => void store.armLive()}>TRY AGAIN</button><button class="btn" onclick={() => pickSample()}>IMPORT A FILE INSTEAD</button></div></div>
      {:else if store.live === 'off' && !take}
        <div class="card" data-record-card="off"><h3>INPUT OFF</h3><p>Turn the input on to see its level. The browser asks for the microphone the first time.</p><div class="row"><button class="btn hot" {...liveControl(store)} onclick={() => void store.armLive()}>TURN ON INPUT</button></div></div>
      {:else if take?.phase === 'waiting'}
        <div class="count" data-record-count>
          <div class="num">{beatsLeft || ''}</div>
          <div class="dots">{#each Array.from({ length: beatsPerBar }, (_, i) => i) as i (i)}<i class:on={i < beatsPerBar - beatsLeft + 1 && beatsLeft > 0}></i>{/each}</div>
          <div class="sub">{take.mode === 'song' ? 'COUNT-IN · RECORDING STARTS ON THE BAR' : 'STARTING'}</div>
        </div>
      {/if}
    </div>
    <div class="side">
      {#if take}
        <div class="clock" class:hot={take.phase !== 'waiting'} data-record-clock>{take.phase === 'waiting' ? `−${mss(countLeft / SAMPLE_RATE)}` : mss(take.seconds)}<small>{take.phase === 'waiting' ? 'COUNT-IN' : take.phase === 'finishing' ? 'ENDING' : 'RECORDING'}{take.bars ? ` · ${take.bars} BAR${take.bars > 1 ? 'S' : ''}` : ''}</small></div>
        <button class="big on" data-record-stop onclick={() => void store.recordFromView()}>{take.phase === 'waiting' ? '✕ CANCEL' : '■ STOP'}</button>
        <div class="hint">{#if take.phase === 'waiting'}<b>ENTER</b> or <b>ESC</b> cancels{:else}{take.mode === 'song' ? 'stops at the next launch quantum' : 'stops at once'}<br><b>ENTER</b> twice stops at once · <b>ESC</b> throws it away{/if}</div>
      {:else if review?.clip.audio}
        <div class="clock" data-record-review={review.clip.id}>{mss(review.clip.audio.frames / STORE_RATE)}<small>{review.clip.name} · {Math.round(review.clip.lengthTicks / TICKS_PER_BAR)} BAR{review.clip.lengthTicks > TICKS_PER_BAR ? 'S' : ''}</small></div>
        <div class="acts">
          <button class="btn" data-record-play {...liveControl(store)} onclick={play}>{playing ? '■ STOP' : '▶ PLAY TAKE'}</button>
          <button class="btn hot" title="The take is already in this slot" onclick={() => store.select({ track: review.track, scene: review.slot })}>✓ IN {trackName(review.track)} SLOT {review.slot + 1}</button>
          <button class="btn" data-record-wave onclick={openWave}>OPEN IN WAVE</button>
          <button class="btn" onclick={() => void slice()}>SLICE → STEPS</button>
          <button class="btn ghost" data-record-discard onclick={() => store.discardTake(review.clip.id)}>✕ DISCARD</button>
        </div>
        <button class="big again" data-record-rec {...liveControl(store)} disabled={recDisabled} onclick={() => void store.recordFromView()}>● RECORD AGAIN</button>
      {:else}
        <div class="clock">0:00.0<small>{inputStatus}</small></div>
        <button class="big" data-record-rec {...liveControl(store)} disabled={recDisabled} onclick={() => void store.recordFromView()}>● REC</button>
        <div class="hint">{#if store.liveRender}Choose a track and slot for your next take{:else}<b>ENTER</b> record · <b>ENTER</b> again stops<br>the input shows live before you record{/if}</div>
      {/if}
    </div>
  </div>

  <div class="takes" data-record-takes>
    <span class="lab vert">TAKES</span>
    {#each store.takes as k (k.clip)}
      {@const at = takeOf(k.clip)}
      <button class="take" class:on={store.reviewTake === k.clip} data-record-take={k.clip} onclick={() => { if (!store.take) store.reviewTake = k.clip; }}>
        <span class="n"><span>{k.name}</span><span>{mss(k.seconds)}</span></span>
        <span class="w">{at ? `→ ${trackName(at.track)} slot ${at.slot + 1}` : 'SAMPLES only'}</span>
      </button>
    {:else}
      <span class="into">No takes yet. Each take is saved in SAMPLES too, so nothing you record is lost.</span>
    {/each}
  </div>
</div>

<style>
  .rec { position: relative; height: 100%; min-height: 0; overflow: hidden; display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; background: var(--ground); font-family: var(--mono); color: var(--text); }
  .bar { display: flex; align-items: center; gap: 14px; padding: 6px 10px; border-bottom: 1px solid var(--line); background: var(--panel); min-width: 0; overflow: hidden; }
  .lab { font: 700 9px var(--mono); letter-spacing: .12em; color: var(--muted); white-space: nowrap; }
  .lab.ok { color: var(--green); } .lab.ask { color: var(--yellow); } .lab.bad { color: var(--pink); }
  .grp { display: flex; align-items: center; gap: 6px; flex: none; }
  .grow { flex: 1; }
  .chs { display: flex; gap: 2px; }
  .chs > span, .chs button, .sel, select { height: 20px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--line2); background: var(--cell); border-radius: 2px; font: 700 10px var(--mono); color: var(--soft); padding: 0 6px; white-space: nowrap; }
  .chs .on { background: var(--text); color: var(--ground); }
  .chs button:disabled { opacity: .4; cursor: default; }
  .chs button.on:disabled { opacity: .7; }
  select { color: var(--text); max-width: 220px; cursor: pointer; }
  .sel { color: var(--text); }
  .meter { width: 160px; height: 10px; background: var(--cell); border: 1px solid var(--line2); position: relative; overflow: hidden; }
  .meter i { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, var(--green) 0 120px, var(--yellow) 120px 145px, var(--pink) 145px); }
  .db { font: 700 11px var(--mono); min-width: 50px; }
  .into { font: 600 10px var(--mono); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .into :global(b) { color: var(--yellow); }
  .bad { color: var(--pink); }
  .stage { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 200px; border-bottom: 1px solid var(--line); min-height: 0; }
  .scope { position: relative; overflow: hidden; }
  .scope.trim { cursor: ew-resize; }
  canvas { position: absolute; left: 0; top: 0; display: block; }
  .side { display: flex; flex-direction: column; gap: 10px; padding: 12px; border-left: 1px solid var(--line); background: var(--ground); min-height: 0; overflow: auto; }
  .clock { font: 800 30px var(--mono); text-align: right; }
  .clock.hot { color: var(--pink); }
  .clock small { display: block; font: 700 9px var(--mono); color: var(--muted); letter-spacing: .12em; margin-top: 2px; }
  .big { height: 54px; flex: none; border-radius: 4px; font: 800 16px var(--mono); letter-spacing: .1em; border: 2px solid var(--pink); color: var(--pink); background: #FF3DA814; cursor: pointer; }
  .big.on { background: var(--pink); color: #000; }
  .big.again { height: 40px; font-size: 12px; }
  .big:disabled { border-color: var(--line2); color: var(--muted); background: var(--cell); cursor: default; }
  .hint { font: 600 10px var(--mono); color: var(--muted); line-height: 1.5; text-align: right; }
  .hint b { color: var(--text); }
  .acts { display: flex; flex-direction: column; gap: 5px; }
  .btn { display: inline-flex; align-items: center; justify-content: center; height: 26px; padding: 0 10px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); font: 700 10px var(--mono); letter-spacing: .06em; color: var(--text); white-space: nowrap; cursor: pointer; }
  .btn.hot { background: var(--orange); color: #000; border-color: var(--orange); }
  .btn.ghost { color: var(--muted); }
  .card { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(440px, 90%); background: var(--card); border: 1px solid var(--line2); border-radius: 4px; box-shadow: 0 10px 28px rgba(0,0,0,.6); padding: 14px 16px; display: flex; flex-direction: column; gap: 9px; }
  .card.blocked { border-color: var(--pink); }
  .card h3 { margin: 0; font: 800 12px var(--mono); letter-spacing: .1em; }
  .card.blocked h3 { color: var(--pink); }
  .card p { margin: 0; font: 500 12px var(--sans); color: var(--soft); line-height: 1.45; }
  .card p.small { font: 600 10px var(--mono); color: var(--muted); }
  .card .row { display: flex; gap: 8px; }
  .count { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); text-align: center; pointer-events: none; }
  .count .num { font: 800 110px var(--mono); line-height: 1; min-height: 110px; }
  .count .dots { display: flex; gap: 14px; justify-content: center; margin-top: 10px; }
  .count .dots i { width: 14px; height: 14px; border-radius: 50%; background: var(--line2); }
  .count .dots i.on { background: var(--yellow); }
  .count .sub { font: 700 10px var(--mono); color: var(--muted); letter-spacing: .1em; margin-top: 12px; }
  .takes { display: flex; gap: 8px; padding: 7px 10px; background: var(--panel); align-items: stretch; min-height: 56px; overflow-x: auto; }
  .vert { writing-mode: vertical-rl; transform: rotate(180deg); text-align: center; }
  .take { width: 160px; flex: none; border: 1px solid var(--line2); background: var(--cell); border-radius: 3px; padding: 5px 7px; display: flex; flex-direction: column; gap: 4px; text-align: left; color: var(--text); cursor: pointer; font-family: var(--mono); }
  .take.on { border-color: var(--pink); }
  .take .n { font: 700 10px var(--mono); display: flex; justify-content: space-between; }
  .take .w { font: 600 9px var(--mono); color: var(--muted); }
  .takes > .into { align-self: center; }
</style>
