<script lang="ts">
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { slicePoints, type SliceMode } from '../audio-clips.ts';
  import { getSample, regionMono } from '../samples.ts';
  import Chip from './Chip.svelte';
  import { peaksOf } from './audio-ui.ts';
  import { snapTrimEdge } from '../sample-edit.ts';

  /**
   * WAVE: an audio clip's region over its whole source. Drag the orange edges to trim, inside the region to shift
   * it. GAIN, WARP, SOURCE tempo, SLICE (a preview of the markers until SLICE → STEPS cuts), REVERSE, NORMALISE.
   * The waveform is drawn on a canvas from peaks computed once per sample.
   */
  let { store }: { store: Store } = $props();

  const clip = $derived(store.selectedClip);
  const a = $derived(clip?.audio ?? null);
  const track = $derived(store.track);
  const slot = $derived(store.scene);
  /** Frames in the whole source (the x axis). */
  const total = $derived(a ? (store.samples.find((x) => x.id === a.sample)?.frames ?? store.audioWork.info(a.sample)?.frames ?? a.start + a.frames) : 1);
  const status = $derived(store.stretchStatus(clip));
  const tv = $derived(store.tracks[store.track]);
  const playing = $derived(!!tv && tv.slot === store.scene && store.playing);

  let peaks = $state.raw<Float32Array | null>(null);
  let missing = $state(false);
  let snap = $state(false);
  let snapPcm = $state.raw<Float32Array | null>(null);
  const sampleId = $derived(a?.sample);
  $effect(() => {
    const id = sampleId;
    peaks = null;
    missing = false;
    if (!id) return;
    void peaksOf(id).then((p) => { if (untrack(() => sampleId) === id) { peaks = p; missing = !p; } });
  });

  $effect(() => {
    const id = sampleId;
    snapPcm = null;
    if (!snap || !id) return;
    let stale = false;
    void getSample(id).then(pcm => {
      if (stale) return;
      snapPcm = pcm;
      if (!pcm) { snap = false; store.flash('the sample is not on this machine'); }
    });
    return () => { stale = true; };
  });

  /** SLICE: the mode picked here, and its markers (frames from the region start), before SLICE → STEPS cuts. */
  let preview = $state<SliceMode | null>(null);
  let previewPts = $state.raw<number[]>([]);
  let lastClip = '';
  $effect(() => { const id = clip?.id ?? ''; if (id !== untrack(() => lastClip)) { lastClip = id; preview = null; } });
  // The preview follows the region: trimming re-fits the markers.
  /** What the preview depends on: the region, not every edit of the clip. */
  const regionKey = $derived(a ? `${clip?.id}|${a.sample}|${a.start}|${a.frames}|${clip?.lengthTicks}` : '');
  $effect(() => {
    void regionKey;
    const c = untrack(() => clip);
    const m = preview;
    if (!c?.audio || m === null) { previewPts = []; return; }
    let gone = false;
    void (async () => {
      let mono: Float32Array | undefined;
      if (m === 'transients') {
        const pcm = await getSample(c.audio!.sample);
        if (!pcm) { store.flash('the sample is not on this machine'); preview = null; return; }
        mono = regionMono(pcm, c.audio!.start, c.audio!.frames);
      }
      if (gone) return;
      const pts = slicePoints(c, m, mono);
      if (typeof pts === 'string') { store.flash(pts); preview = null; return; }
      previewPts = pts;
    })();
    return () => { gone = true; };
  });
  const markers = $derived(preview !== null ? previewPts : (a?.slices ?? []));
  const SLICES: [SliceMode, string][] = [['off', 'OFF'], ['transients', 'TRANSIENTS'], ['1/4', '1/4'], ['1/8', '1/8'], ['1/16', '1/16']];
  const modeOn = (m: SliceMode) => (preview !== null ? preview === m : m === 'off' && !a?.slices);

  async function pickSlice(m: SliceMode) {
    const c = clip;
    if (!c?.audio) return;
    if (m === 'off') {
      preview = null;
      if (c.audio.slices) await store.sliceClip(track, slot, 'off');
      return;
    }
    preview = m;
  }

  async function sliceToSteps() {
    if (!a) return;
    if (preview !== null) {
      const r = await store.sliceClip(track, slot, preview);
      if (!r.ok) return;
      preview = null;
    } else if (!a.slices) { store.flash('pick TRANSIENTS or a grid first'); return; }
    store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: 'steps' } }));
  }

  const setBpm = (bpm: number) => { if (Number.isFinite(bpm)) store.setAudio(track, slot, { bpm: Math.round(Math.min(999, Math.max(20, bpm)) * 10) / 10 }, `gesture:bpm:${clip?.id}`); };
  const setGain = (g: number) => { if (Number.isFinite(g)) store.setAudio(track, slot, { gain: Math.round(Math.min(24, Math.max(-70, g)) * 10) / 10 }, `gesture:gain:${clip?.id}`); };

  // ---------------------------------------------------------------- canvas
  let box = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  $effect(() => {
    if (!box) return;
    const ro = new ResizeObserver(([e]) => { w = Math.floor(e!.contentRect.width); h = Math.floor(e!.contentRect.height); });
    ro.observe(box);
    return () => ro.disconnect();
  });

  $effect(() => {
    const cv = canvas;
    if (!cv || !w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0A0A0C';
    g.fillRect(0, 0, w, h);
    if (!a) return;
    const x0 = (a.start / total) * w;
    const x1 = ((a.start + a.frames) / total) * w;
    g.fillStyle = '#16161B';
    g.fillRect(x0, 0, x1 - x0, h);
    const mid = h / 2;
    g.fillStyle = '#26262E';
    g.fillRect(0, mid, w, 1);
    const p = peaks;
    if (p) {
      const n = p.length >> 1;
      const amp = Math.pow(10, a.gain / 20) * (h / 2 - 6);
      for (let x = 0; x < w; x++) {
        const b0 = Math.floor((x / w) * n);
        const b1 = Math.max(b0 + 1, Math.floor(((x + 1) / w) * n));
        let lo = 0;
        let hi = 0;
        for (let b = b0; b < b1 && b < n; b++) { lo = Math.min(lo, p[b * 2]!); hi = Math.max(hi, p[b * 2 + 1]!); }
        const inside = x >= x0 && x < x1;
        g.fillStyle = inside ? '#EDEDF0' : '#3A3A44';
        const top = mid - Math.min(1, hi) * amp;
        const bot = mid - Math.max(-1, lo) * amp;
        g.fillRect(x, top, 1, Math.max(1, bot - top));
      }
    }
    // Slice markers, numbered.
    g.font = '700 9px "JetBrains Mono", monospace';
    g.textBaseline = 'top';
    const span = x1 - x0;
    markers.forEach((m, i) => {
      const x = Math.round(x0 + (m / a.frames) * span);
      g.fillStyle = preview !== null ? '#FFD21F' : '#EDEDF0';
      g.fillRect(x, 0, 1, h);
      const label = String(i + 1);
      const tw = g.measureText(label).width + 6;
      g.fillRect(x, 2, tw, 12);
      g.fillStyle = '#0A0A0C';
      g.fillText(label, x + 3, 3);
    });
  });

  // ---------------------------------------------------------------- trimming
  const MIN = 480;
  const frameAt = (clientX: number) => {
    const r = box!.getBoundingClientRect();
    return Math.round(((clientX - r.left) / r.width) * total);
  };

  function grab(e: PointerEvent, what: 'start' | 'end' | 'move') {
    if (e.button !== 0 || e.ctrlKey || !a || !clip) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const key = `gesture:trim:${clip.id}:${performance.now()}`;
    const s0 = a.start;
    const f0 = a.frames;
    const minLength = Math.min(MIN, f0);
    const end0 = s0 + f0;
    const grabAt = frameAt(e.clientX);
    el.onpointermove = (ev) => {
      if (!ev.buttons) return;
      const f = frameAt(ev.clientX);
      const edge = (lo: number, hi: number) => snapPcm ? snapTrimEdge(snapPcm, f, lo, hi) : Math.max(lo, Math.min(hi, f));
      if (what === 'start') {
        const start = edge(0, end0 - minLength);
        store.setAudio(track, slot, { start, frames: end0 - start }, key);
      } else if (what === 'end') {
        const end = edge(s0 + minLength, total);
        store.setAudio(track, slot, { frames: end - s0 }, key);
      } else {
        const start = Math.max(0, Math.min(total - f0, s0 + f - grabAt));
        store.setAudio(track, slot, { start }, key);
      }
    };
    el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; el.onpointerup = null; };
  }

  const fmtS = (frames: number) => `${(frames / 48000).toFixed(frames < 480000 ? 3 : 1)} s`;
  const pct = (f: number) => `${(f / total) * 100}%`;
</script>

<div class="wave" data-wave>
  {#if !clip}
    <div class="empty"><p>No clip in {store.selectedTrack.name} slot {store.scene + 1}.</p><p class="sub">Drop an audio file on a GROOVE cell, or FILE › Import sample… (⌘I).</p></div>
  {:else if !a}
    <div class="empty"><p>{clip.name} plays notes, not audio.</p><p class="sub">WAVE edits audio clips: drop a sample on a cell or bounce this one (⌘B).</p></div>
  {:else}
    <div class="bar">
      <span class="chipbox" data-wave-gain><Chip label="GAIN" value={`${a.gain > 0 ? '+' : ''}${a.gain.toFixed(1)} dB`} title="Clip gain: drag, scroll or type · double-click 0 dB"
        onstep={(d, fine) => setGain(a.gain + d * (fine ? 0.1 : 0.5))} onedit={(t) => setGain(parseFloat(t))} onreset={() => setGain(0)} /></span>
      <span class="grp"><span class="k">WARP</span><span class="seg" data-wave-warp>
        <button class:on={!a.warp} onclick={() => a.warp && store.setAudio(track, slot, { warp: false })}>OFF</button>
        <button class:on={!!a.warp} title="Stretch the clip offline to the song tempo" onclick={() => !a.warp && void store.stretchClip(track, slot)}>BEATS</button>
      </span></span>
      <span class="grp"><span class="chipbox" data-wave-bpm><Chip label="SOURCE" value={`${+a.bpm.toFixed(1)} BPM`} title="The tempo the sample was played at: drag, scroll or type"
        onstep={(d, fine) => setBpm(a.bpm + d * (fine ? 0.1 : 1))} onedit={(t) => setBpm(parseFloat(t))} /></span>
        <span class="seg"><button title="Double the source tempo" data-wave-bpm-x2 onclick={() => setBpm(a.bpm * 2)}>×2</button><button title="Halve the source tempo" data-wave-bpm-half onclick={() => setBpm(a.bpm / 2)}>÷2</button></span></span>
      <span class="grp"><span class="k">SLICE</span><span class="seg" data-wave-slice>
        {#each SLICES as [m, l] (m)}
          <button class:on={modeOn(m)} data-slice-mode={m} onclick={() => void pickSlice(m)}>{l}</button>
        {/each}
      </span></span>
      <span class="seg">
        <button class:on={snap} aria-pressed={snap} data-wave-snap title="Snap source trim edges to a zero crossing within 5 ms" onclick={() => (snap = !snap)}>ZERO SNAP</button>
        <button class:on={!!a.reverse} data-wave-reverse onclick={() => store.setAudio(track, slot, { reverse: !a.reverse })}>REVERSE</button>
        <button data-wave-normalise title="Clip gain so the region peaks at 0 dBFS" onclick={() => void store.normaliseClip(track, slot)}>NORMALISE</button>
      </span>
      <button class="hot" data-wave-slice-steps disabled={preview === null && !a.slices} title="Cut the sample at the markers: one note per slice (36, 37…) in STEPS" onclick={() => void sliceToSteps()}>SLICE → STEPS</button>
    </div>
    <div class="info">
      <span>{fmtS(a.start)} → {fmtS(a.start + a.frames)} · {fmtS(a.frames)}</span>
      {#if markers.length > 1}<span class:pv={preview !== null} data-wave-slices={markers.length}>{markers.length} SLICES{preview !== null ? ' · PREVIEW' : ''}</span>{/if}
      {#if a.reverse}<span>REVERSED</span>{/if}
      <span class="st" data-stretch-status={status} class:ok={status === 'ready'} class:busy={status === 'rendering' || status === 'waiting'} class:bad={!['off', 'ready', 'rendering', 'waiting'].includes(status)}>
        {status === 'off' ? `UNWARPED · plays at ${+a.bpm.toFixed(1)} BPM` : `STRETCH ${+a.bpm.toFixed(1)} → ${+store.project.bpm.toFixed(1)} · ×${(a.bpm / store.project.bpm).toFixed(2)} · ${status}`}
      </span>
    </div>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="view" bind:this={box} onpointerdown={(e) => { const f = frameAt(e.clientX); if (f >= a.start && f <= a.start + a.frames) grab(e, 'move'); }}>
      <canvas bind:this={canvas} style:width="{w}px" style:height="{h}px"></canvas>
      {#if missing}<div class="miss">the sample is not in this browser: it plays silence</div>{/if}
      <div class="shade" style:left="0" style:width={pct(a.start)}></div>
      <div class="shade" style:left={pct(a.start + a.frames)} style:right="0"></div>
      <div class="edge" data-wave-edge="start" role="slider" aria-label="Region start" aria-valuenow={a.start} tabindex="-1" style:left={pct(a.start)} onpointerdown={(e) => grab(e, 'start')}></div>
      <div class="edge" data-wave-edge="end" role="slider" aria-label="Region end" aria-valuenow={a.start + a.frames} tabindex="-1" style:left={pct(a.start + a.frames)} onpointerdown={(e) => grab(e, 'end')}></div>
      {#if playing && tv}<div class="head" style:left={pct(a.start + (a.reverse ? 1 - tv.progress : tv.progress) * a.frames)}></div>{/if}
    </div>
  {/if}
</div>

<style>
  .wave { flex: 1; min-height: 0; display: flex; flex-direction: column; font-family: var(--mono); }
  .empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; color: var(--soft); font-size: 13px; }
  .empty p { margin: 0; }
  .empty .sub { color: var(--muted); font: 11px var(--mono); }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 5px 8px; border-bottom: 1px solid var(--line); }
  .grp { display: flex; align-items: center; gap: 6px; }
  .k { font-size: 9px; letter-spacing: 0.12em; color: var(--muted); }
  .chipbox { display: flex; height: 22px; }
  .chipbox :global(.chip) { border-right: 0; padding: 0; }
  .chipbox :global(.chip .v) { font-size: 11px; border: 1px solid var(--line2); border-radius: 2px; padding: 2px 6px; background: var(--card); }
  .seg { display: flex; gap: 2px; }
  .seg button { border: 1px solid var(--line2); border-radius: 2px; padding: 3px 7px; background: var(--card); color: var(--muted); font: 700 10px var(--mono); }
  .seg button.on { background: var(--text); color: var(--ground); border-color: var(--text); }
  .hot { margin-left: auto; border: 0; border-radius: 2px; padding: 4px 10px; background: var(--orange); color: var(--ground); font: 800 10px var(--mono); letter-spacing: 0.04em; }
  .hot:disabled { background: #4A4A55; }
  .info { display: flex; gap: 14px; padding: 3px 8px; font-size: 10px; color: var(--muted); white-space: nowrap; overflow: hidden; }
  .info .pv { color: var(--yellow); }
  .st { margin-left: auto; text-transform: uppercase; }
  .st.ok { color: var(--green); }
  .st.busy { color: var(--yellow); }
  .st.bad { color: var(--pink); }
  .view { position: relative; flex: 1; min-height: 40px; margin: 0 12px 8px; cursor: grab; touch-action: none; }
  canvas { position: absolute; left: 0; top: 0; display: block; }
  .shade { position: absolute; top: 0; bottom: 0; background: rgba(10, 10, 12, 0.35); pointer-events: none; }
  .edge { position: absolute; top: 0; bottom: 0; width: 9px; margin-left: -4px; cursor: ew-resize; }
  .edge::after { content: ''; position: absolute; left: 3px; top: 0; bottom: 0; width: 3px; background: var(--orange); }
  .head { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--green); pointer-events: none; }
  .miss { position: absolute; left: 8px; top: 8px; color: var(--yellow); font-size: 10px; }
</style>
