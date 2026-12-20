<script lang="ts">
  import { emptyClip, autoValue, meterBar, meterBeat, meterGroups, validMeter, METER_UNITS, type MeterPoint, PPQ, regionEnd, songEnd, TICKS_PER_BAR, TICKS_PER_STEP, MAX_TRACKS, type AutoPoint, type Region, type TempoPoint } from '@wubl/engine';
  import { autoLane } from '../arrange.ts';
  import { type Store } from '../state.svelte.ts';
  import { dragGesture, openMenu, SEP } from './gesture.ts';
  import { automationMenu, trackMenu, trackTarget } from './menus.ts';
  import { liveControl } from './live-control.ts';
  import ParamPicker from './ParamPicker.svelte';
  import { fmtAutoValue, paramLabel } from './param-label.ts';
  import type { AutoSel } from '../state.svelte.ts';
  import { carriesFiles, dropFiles, importFiles } from './audio-ui.ts';
  import { tick as tick_ } from 'svelte';

  let { store }: { store: Store } = $props();

  const BAR = TICKS_PER_BAR;
  const arr = $derived(store.arrangement);
  const loop = $derived(arr.loop);
  const meter = $derived(store.meter);
  const mixed = $derived((arr.meter?.length ?? 0) > 0);
  const musicalBar = (tick: number) => Math.floor(meter.bar(tick));
  const snapTick = (tick: number, fine = false) => meter.snap(tick, fine);
  const moveGrid = (tick: number, dir: number, fine: boolean) => {
    if (!fine) return meter.tick(Math.round(meter.bar(tick)) + dir);
    const at = meter.snap(tick, true);
    return Math.max(0, at + dir * meterBeat(meter.meter(at + Math.min(0, dir))));
  };
  /** Bars the song needs: at least 32, always a few past the last thing placed, in steps of 8. */
  const songBars = $derived.by(() => {
    const far = Math.max(songEnd(arr), loop.endTick, store.cue, store.songTick ?? 0, ...meter.segments.map((m) => m.tick), ...store.openTakes.map((k) => k.startTick + k.lengthTicks));
    return Math.max(32, Math.ceil((far / BAR + 4) / 8) * 8);
  });

  // ---------------------------------------------------------------- zoom and scroll
  /** The heads column: the lanes start this far into the scrolled content. */
  const HEADS = 190;
  /** Ruler + tempo + markers: pinned to the top while the lanes scroll under them. */
  const PINNED = 58;
  /** Fit never squeezes a bar under this: a longer song scrolls instead. */
  const FIT_FLOOR = 14;
  const MAX_BAR_PX = 640;
  const TRACK_H = [22, 160] as const;
  const zoom = store.timelineZoom;
  let tl: HTMLElement | undefined = $state();
  /** The pane's lane viewport (px) and scroll position, kept in step by a ResizeObserver and the scroll event. */
  let viewW = $state(0);
  let viewH = $state(0);
  let sx = $state(0);
  let sy = $state(0);
  /** Px per bar that shows the whole song across the pane. */
  const musicalBars = $derived(Math.ceil(meter.bar(songBars * BAR)) - 1);
  const fitPx = $derived(viewW > 0 ? viewW / songBars : 40);
  const minPx = $derived(Math.max(0.5, Math.min(FIT_FLOOR, fitPx)));
  const barPx = $derived(Math.min(MAX_BAR_PX, Math.max(minPx, zoom.barPx ?? Math.max(FIT_FLOOR, fitPx))));
  /** Bars drawn: the song, stretched to fill the pane when zoomed out past it. */
  const bars = $derived(Math.max(songBars, viewW > 0 ? Math.ceil(viewW / barPx) : songBars));
  const total = $derived(bars * BAR);
  const pct = (tick: number) => `${(tick / total) * 100}%`;
  const STEPS = [1, 2, 4, 8, 16, 32, 64, 128];
  /** Ruler labels every `rulerStep` bars: the smallest step whose labels never touch. */
  const rulerStep = $derived(STEPS.find((s) => s * barPx >= (bars >= 1000 ? 40 : 32)) ?? 256);
  /** Grid lines every `gridStep` bars: dense enough to count, never a smear. */
  const gridStep = $derived(STEPS.find((s) => s * barPx >= 7) ?? 256);
  /** Sixteenth/beat lines when a bar is wide enough to read them. */
  const beatPx = $derived(barPx >= 64 ? barPx / 4 : 0);
  /** What's on screen, in bars (1-based, inclusive) and tracks. */
  const visFrom = $derived(sx / barPx);
  const visTo = $derived((sx + viewW) / barPx);
  const visTick = $derived({ from: visFrom * BAR, to: visTo * BAR });

  const gridLines = $derived.by(() => {
    const labels = new Map<number, { bar: number; tick: number; signature?: string }>();
    const paths = { bars: '', pulses: '', subdivisions: '' };
    const from = Math.max(1, musicalBar(visTick.from) - 1);
    const to = Math.ceil(meter.bar(Math.min(total, visTick.to))) + 1;
    for (let b = from; b <= to; b++) {
      const t = meter.tick(b);
      if (t >= total) break;
      const m = meter.meter(t);
      const width = meterBar(m) / BAR * barPx;
      const step = STEPS.find((n) => n * width >= 32) ?? 256;
      if ((b - 1) % step === 0) labels.set(b, { bar: b, tick: t });
      if (mixed && width >= 7) paths.bars += `M${t} 0v1`;
      if (mixed && width / m.beats >= 8) {
        const unit = meterBeat(m);
        for (let i = 1; i < m.beats; i++) paths.subdivisions += `M${t + i * unit} 0v1`;
        let pulse = t;
        for (const n of meterGroups(m).slice(0, -1)) {
          pulse += n * unit;
          paths.pulses += `M${pulse} 0v1`;
        }
      }
    }
    for (const m of meter.segments) {
      if (m.tick >= total || m.bar < from || m.bar > to) continue;
      if (mixed) labels.set(m.bar, { bar: m.bar, tick: m.tick, signature: `${m.beats}/${m.unit}` });
    }
    return { labels: [...labels.values()].sort((a, b) => a.bar - b.bar), paths };
  });

  let meterEdit = $state<{ bar: number; beats: number; unit: MeterPoint['unit']; groups: string } | null>(null);
  function openMeter(bar: number) {
    const m = meter.meter(meter.tick(bar));
    meterEdit = { bar, beats: m.beats, unit: m.unit, groups: m.groups?.join('+') ?? '' };
  }
  function saveMeter(e: SubmitEvent) {
    e.preventDefault();
    if (!meterEdit) return;
    const { bar, beats, unit, groups } = meterEdit;
    const point = { bar, beats, unit, ...(groups.trim() ? { groups: groups.split('+').map(Number) } : {}) };
    if (!validMeter(point)) { store.flash('Enter groups that add up to the numerator, such as 2+2+3'); return; }
    store.setMeter(bar, point);
    meterEdit = null;
  }

  function measure() {
    if (!tl) return;
    viewW = Math.max(0, tl.clientWidth - HEADS);
    viewH = tl.clientHeight;
    sx = tl.scrollLeft;
    sy = tl.scrollTop;
  }
  $effect(() => {
    if (!tl) return;
    const ro = new ResizeObserver(measure);
    ro.observe(tl);
    measure();
    // Back where it was before a view switch.
    tl.scrollLeft = store.timelineScroll.left;
    tl.scrollTop = store.timelineScroll.top;
    measure();
    const onWheel = (e: WheelEvent) => wheel(e);
    tl.addEventListener('wheel', onWheel, { passive: false });
    return () => { ro.disconnect(); tl?.removeEventListener('wheel', onWheel); };
  });
  let frame = 0;
  /** When the timeline last scrolled itself (follow, zoom, overview): a scroll not ours, while playing, lets go of the playhead. */
  let ownScroll = 0;
  function setScroll(left: number | null, top: number | null = null) {
    if (!tl) return;
    ownScroll = performance.now();
    if (left !== null) tl.scrollLeft = Math.max(0, left);
    if (top !== null) tl.scrollTop = Math.max(0, top);
  }
  function onScroll() {
    if (store.playing && zoom.follow && tl && Math.abs(tl.scrollLeft - sx) > 1 && performance.now() - ownScroll > 250) zoom.follow = false;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!tl) return;
      sx = tl.scrollLeft;
      sy = tl.scrollTop;
      store.timelineScroll = { left: sx, top: sy };
    });
  }

  /** Scroll so `tick` sits `at` px into the lane viewport (after the DOM has the new width). */
  async function scrollTickTo(tick: number, at: number) {
    await tick_();
    if (!tl) return;
    setScroll((tick / BAR) * barPx - at);
    measure();
  }
  /** Horizontal zoom by `factor`, keeping `tick` where it is on screen (default: the middle of the view). */
  function zoomX(factor: number, anchorTick?: number, anchorPx?: number) {
    const at = anchorPx ?? viewW / 2;
    const t = anchorTick ?? ((sx + at) / barPx) * BAR;
    zoom.barPx = Math.min(MAX_BAR_PX, Math.max(minPx, barPx * factor));
    void scrollTickTo(t, at);
  }
  /** The row height tracks draw at now: the set one, or what fit gives them. */
  function trackHeight(): number {
    if (zoom.trackH) return zoom.trackH;
    const l = area?.querySelector<HTMLElement>('.lane[data-lane]');
    return l?.offsetHeight ?? 40;
  }
  function zoomY(factor: number) {
    zoom.trackH = Math.round(Math.min(TRACK_H[1], Math.max(TRACK_H[0], trackHeight() * factor)));
  }
  function fit() {
    zoom.barPx = null;
    zoom.trackH = null;
    if (tl) { setScroll(0, 0); measure(); }
  }

  /** ⌘/ctrl-wheel (and trackpad pinch) zooms across the bars at the pointer; ⌥-wheel sets track height. A plain wheel scrolls. */
  function wheel(e: WheelEvent) {
    if (!tl) return;
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const at = e.clientX - tl.getBoundingClientRect().left - HEADS;
      if (at < 0) { zoomY(Math.exp(-dy * 0.004)); return; }
      zoomX(Math.exp(-dy * 0.004), ((sx + at) / barPx) * BAR, at);
      return;
    }
    if (e.altKey) {
      e.preventDefault();
      zoomY(Math.exp(-dy * 0.003));
      return;
    }
  }

  // Follow: while playing, page the view on when the playhead runs off its right edge.
  $effect(() => {
    const p = store.songTick;
    if (p === null || !zoom.follow || !tl || viewW <= 0) return;
    if (p < visTick.from || p > visTick.to - (viewW * 0.04 / barPx) * BAR) {
      setScroll((p / BAR) * barPx - viewW * 0.1);
    }
  });

  /** The cue moved off screen (arrows, Home, a marker, the agent): bring it into view. */
  let lastCue = -1;
  $effect(() => {
    const c = store.cue;
    if (c === lastCue || !tl || viewW <= 0) return;
    lastCue = c;
    if (store.songTick !== null) return;
    if (c < visTick.from || c > visTick.to) setScroll((c / BAR) * barPx - viewW * 0.25);
  });

  /** The selected track's lane, scrolled into view when it changes (arrows, the mixer, the agent). */
  $effect(() => {
    const i = store.track;
    if (!area || !tl) return;
    const lane = area.querySelector<HTMLElement>(`[data-lane="${i}"]`);
    if (!lane) return;
    const top = lane.offsetTop - PINNED, bottom = lane.offsetTop + lane.offsetHeight - tl.clientHeight;
    if (tl.scrollTop > top) setScroll(null, top);
    else if (tl.scrollTop < bottom) setScroll(null, Math.min(top, bottom));
  });

  // ---------------------------------------------------------------- overview
  let overview: HTMLElement | undefined = $state();
  const rowsTotal = $derived(Math.max(1, store.project.tracks.length));
  // Measure after Svelte has applied the new row heights. A derived read during the update can
  // still see the old layout and leave the visible previews blank until the next scroll.
  let visRows = $state.raw({ from: 0, to: 0 });
  $effect(() => {
    void sy; void viewH; void trackRows;
    if (!area || !tl) return;
    const top = tl.getBoundingClientRect().top + PINNED;
    const bottom = tl.getBoundingClientRect().bottom;
    let from = -1, to = -1;
    area.querySelectorAll<HTMLElement>('[data-lane]').forEach((l) => {
      const r = l.getBoundingClientRect();
      const i = Number(l.dataset.lane);
      if (r.bottom > top + 2 && r.top < bottom - 2) { if (from < 0) from = i; to = i + 1; }
    });
    visRows = from < 0 ? { from: 0, to: rowsTotal } : { from, to };
  });
  const ovTotal = $derived(Math.max(songBars, bars) * BAR);
  function overviewPointer(e: PointerEvent) {
    if (e.button !== 0 || !overview || !tl) return;
    const el = overview;
    el.setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    const tickOf = (x: number) => Math.max(0, Math.min(1, (x - r.left) / r.width)) * ovTotal;
    const rowOf = (y: number) => Math.max(0, Math.min(1, (y - r.top) / r.height)) * rowsTotal;
    const winW = visTick.to - visTick.from;
    const inside = (() => { const t = tickOf(e.clientX); return t >= visTick.from && t <= visTick.to; })();
    // Grab the window where it was caught; clicking outside it centres the view there.
    const grab = inside ? tickOf(e.clientX) - visTick.from : winW / 2;
    const rowGrab = rowOf(e.clientY) - visRows.from;
    // Moving the view by hand while playing lets go of the playhead.
    if (store.playing) zoom.follow = false;
    const go = (ev: PointerEvent) => {
      if (!tl) return;
      let top: number | null = null;
      if (rowsTotal > visRows.to - visRows.from) {
        const lane = area?.querySelector<HTMLElement>(`[data-lane="${Math.max(0, Math.floor(rowOf(ev.clientY) - (inside ? rowGrab : (visRows.to - visRows.from) / 2)))}"]`);
        if (lane) top = lane.offsetTop - PINNED;
      }
      setScroll(((tickOf(ev.clientX) - grab) / BAR) * barPx, top);
    };
    go(e);
    el.onpointermove = (ev) => { if (ev.buttons) go(ev); };
    el.onpointerup = () => { el.onpointermove = null; el.onpointerup = null; };
  }
  /** A region scrolled half off the left edge keeps its name in view, as long as there's room for it. */
  const namePad = (r: { startTick: number; lengthTicks: number }) => {
    const hidden = sx - (r.startTick / BAR) * barPx;
    if (hidden <= 0) return null;
    return `${Math.round(Math.min(hidden, (r.lengthTicks / BAR) * barPx - 48)) + 4}px`;
  };

  let area: HTMLElement | undefined = $state();
  /** A region being dragged: shown at its preview place, written on release. */
  let drag = $state<{ track: number; id: string; start: number; length: number; offset: number; lane: number; copy: boolean; move: boolean } | null>(null);
  let loopDrag = $state<{ a: number; b: number } | null>(null);

  const tickAt = (clientX: number) => {
    const r = area!.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * total;
  };

  function regionPointer(e: PointerEvent, track: number, r: Region) {
    if (e.button !== 0 || e.ctrlKey) return;
    e.stopPropagation();
    store.selectRegion(track, r.id);
    store.focus = 'centre';
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const box = el.getBoundingClientRect();
    const mode = e.clientX - box.left < 6 ? 'left' : box.right - e.clientX < 6 ? 'right' : 'move';
    const t0 = tickAt(e.clientX);
    const clip = store.regionClip(track, r);
    const L = clip?.lengthTicks ?? BAR;
    let moved = false;
    const laneAt = (ev: PointerEvent) => {
      const l = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-lane]') as HTMLElement | null;
      return l ? Number(l.dataset.lane) : drag?.lane ?? track;
    };
    const finish = (commit: boolean) => {
      el.onpointermove = null;
      el.onpointerup = null;
      window.removeEventListener('keydown', esc, true);
      const d = drag;
      drag = null;
      if (!commit || !d || !moved) return;
      if (mode === 'move' && (d.copy || d.lane !== track)) store.dropRegion(track, r.id, { track: d.lane, start: d.start }, d.copy);
      else store.updateRegion(track, r.id, (x) => ({ ...x, startTick: d.start, lengthTicks: d.length, offsetTicks: d.offset }));
    };
    const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); } };
    window.addEventListener('keydown', esc, true);
    el.onpointermove = (ev) => {
      if (!ev.buttons) return;
      const dt = tickAt(ev.clientX) - t0;
      if (!moved && Math.abs(ev.clientX - e.clientX) < 3 && Math.abs(ev.clientY - e.clientY) < 6) return;
      moved = true;
      const fine = ev.shiftKey;
      const base = { track, id: r.id, lane: track, copy: false, move: false };
      if (mode === 'move') drag = { ...base, start: snapTick(r.startTick + dt, fine), length: r.lengthTicks, offset: r.offsetTicks, lane: laneAt(ev), copy: ev.altKey, move: true };
      else if (mode === 'right') drag = { ...base, start: r.startTick, length: Math.max(PPQ, snapTick(regionEnd(r) + dt, fine) - r.startTick), offset: r.offsetTicks };
      else {
        const s = Math.min(regionEnd(r) - PPQ, snapTick(r.startTick + dt, fine));
        drag = { ...base, start: s, length: regionEnd(r) - s, offset: (((r.offsetTicks + s - r.startTick) % L) + L) % L };
      }
    };
    el.onpointerup = () => finish(true);
  }

  function regionMenu(e: MouseEvent, track: number, r: Region) {
    store.selectRegion(track, r.id);
    const clip = store.regionClip(track, r);
    const at = store.songTick ?? store.cue;
    openMenu(store, e, `region · ${store.project.tracks[track]!.name} · bar ${musicalBar(r.startTick)}`, [
      { label: 'Duplicate', hint: '⌘D · ⌥-drag', run: () => store.duplicateRegion() },
      { label: 'Copy', hint: '⌘C', run: () => store.copyRegion() },
      { label: 'Cut', hint: '⌘X', run: () => store.cutRegion() },
      SEP,
      { label: 'Split at playhead', run: at > r.startTick && at < regionEnd(r) ? () => store.splitRegion(track, r.id) : undefined },
      { label: 'Loop it', hint: 'L', run: () => store.loopSelection() },
      { label: 'Edit clip', hint: 'dbl-click', run: clip ? () => store.openEditor() : undefined },
      { label: 'Make unique', run: clip && !r.clip ? () => store.makeRegionUnique(track, r.id) : undefined },
      SEP,
      ...automationMenu(store, track),
      SEP,
      { label: 'Delete', hint: 'BKSP', danger: true, run: () => store.deleteRegion(track, r.id) },
    ]);
  }

  function laneMenu(e: MouseEvent, track: number) {
    const t = store.project.tracks[track]!;
    const at = meter.floor(tickAt(e.clientX));
    const slot = t.slots[store.scene] ? store.scene : t.slots.findIndex((c) => c !== null);
    const clip = slot >= 0 ? t.slots[slot] : null;
    const cb = store.regionClipboard;
    store.track = track;
    openMenu(store, e, `lane · ${t.name} · bar ${musicalBar(at)}`, [
      { label: clip ? `Place ${clip.name} here` : 'Place a clip here', hint: 'ENTER', run: clip ? () => store.placeClip(track, slot, at) : undefined },
      { label: 'New timeline clip here', run: t.group ? undefined : () => {
        const { beats, unit, groups } = meter.meter(at);
        const c = { ...emptyClip(t.name), lengthTicks: meter.tick(musicalBar(at) + 1) - at, meter: { beats, unit, ...(groups ? { groups } : {}) } };
        if (store.placeTimelineClip(track, at, c)) store.openEditor();
      } },
      { label: `Place scene ${store.project.scenes[store.scene]?.name ?? ''} here`, hint: '⇧ENTER', run: () => { if (!store.placeScene(store.scene, at)) store.flash('that scene is empty'); } },
      { label: 'Paste here', hint: '⌘V', run: cb ? () => { store.setCue(at); store.pasteRegion(); } : undefined },
      SEP,
      { label: 'Set loop: 4 bars from here', run: () => store.setLoop(() => ({ startTick: at, endTick: meter.tick(meter.bar(at) + 4), on: true })) },
      { label: 'Add marker here', run: () => store.addMarker(at) },
      SEP,
      ...automationMenu(store, track),
    ]);
  }

  function headDrag(e: PointerEvent, i: number) {
    const t = store.project.tracks[i]!;
    dragGesture(store, e, { ghost: { label: t.name, color: t.color }, resolve: (el) => trackTarget(store, el, i) });
  }

  /** A desktop audio file dropped on a lane: into the track's first empty slot (from the selected row), placed at the bar. */
  let fileLane = $state<number | null>(null);
  function laneFileDrop(e: DragEvent, track: number) {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    fileLane = null;
    const at = Math.max(0, meter.floor(tickAt(e.clientX)));
    // A song file opens instead (dropFiles); audio goes on the lane.
    void dropFiles(store, e.dataTransfer?.files, async (files) => {
      const t = store.project.tracks[track]!;
      const n = t.slots.length;
      let slot = -1;
      for (let k = 0; k < n && slot < 0; k++) { const r = (store.scene + k) % n; if (!t.slots[r]) slot = r; }
      if (slot < 0) { store.flash(`${t.name} has no empty clip slot`); return; }
      const got = await importFiles(store, files.slice(0, 1), { track, slot });
      if (got) store.placeClip(got.track, got.slot, at);
    });
  }

  function laneClick(e: MouseEvent, track: number) {
    if (store.track !== track) { store.deviceSlot = 0; store.page = 0; }
    store.track = track;
    store.region = null;
    if (e.detail >= 2) {
      const t = store.project.tracks[track];
      const slot = t?.slots[store.scene] ? store.scene : t?.slots.findIndex((c) => c !== null) ?? -1;
      const at = meter.floor(tickAt(e.clientX));
      if (slot < 0 || !store.placeClip(track, slot, at)) store.flash(`${t?.name ?? 'track'} has no clip to place: make one in GROOVE`);
    }
  }

  function rulerPointer(e: PointerEvent) {
    if (e.button !== 0 || e.ctrlKey) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const a = tickAt(e.clientX);
    let dragged = false;
    el.onpointermove = (ev) => {
      if (!ev.buttons) return;
      if (!dragged && Math.abs(ev.clientX - e.clientX) < 4) return;
      dragged = true;
      const b = tickAt(ev.clientX);
      const lo = musicalBar(Math.min(a, b));
      loopDrag = { a: meter.tick(lo), b: meter.tick(Math.max(lo + 1, Math.ceil(meter.bar(Math.max(a, b))))) };
    };
    el.onpointerup = () => {
      el.onpointermove = null;
      el.onpointerup = null;
      const l = loopDrag;
      loopDrag = null;
      if (dragged && l) store.setLoop(() => ({ startTick: l.a, endTick: l.b, on: true }));
      else store.seek(meter.floor(a));
    };
  }

  /** The note marks inside a region: clip notes repeated over its length, in region-relative ticks. */
  function marks(track: number, r: Pick<Region, 'slot' | 'clip' | 'lengthTicks' | 'offsetTicks'>) {
    const clip = store.regionClip(track, r);
    if (!clip || (!clip.notes.length && !clip.torus?.events.length)) return { notes: [] as { x: number; w: number; y: number }[], loops: [] as number[] };
    const L = clip.lengthTicks;
    const lo = Math.min(...clip.notes.map((n) => n.pitch));
    const hi = Math.max(...clip.notes.map((n) => n.pitch));
    const notes: { x: number; w: number; y: number }[] = [];
    const loops: number[] = [];
    for (let base = -(r.offsetTicks % L); base < r.lengthTicks && notes.length < 600; base += L) {
      if (base > 0) loops.push(base);
      const events = clip.torus?.once && base > 0 ? [] : clip.torus?.events ?? [];
      for (const e of events) {
        const x = base + e.tick;
        if (x < 0 || x >= r.lengthTicks) continue;
        notes.push({ x, w: PPQ / 8, y: 'body' in e ? (e.body.slot % 5) / 5 : 1 });
        if (notes.length >= 600) break;
      }
      for (const n of clip.notes) {
        const x = base + n.tick;
        if (x < 0 || x >= r.lengthTicks) continue;
        notes.push({ x, w: Math.max(PPQ / 8, Math.min(n.dur, r.lengthTicks - x)), y: hi === lo ? 0.5 : 1 - (n.pitch - lo) / (hi - lo) });
      }
    }
    return { notes, loops };
  }

  $effect(() => {
    store.keyHandlers.centre = (e) => {
      const k = e.key;
      const fine = e.shiftKey;
      const sel = store.selectedRegion;
      if ((k === 'ArrowLeft' || k === 'ArrowRight') && e.altKey && sel && store.region) {
        const dir = k === 'ArrowRight' ? 1 : -1;
        store.updateRegion(store.region.track, sel.id, (r) => ({ ...r, startTick: moveGrid(r.startTick, dir, fine) }), `nudge:${sel.id}`);
        return true;
      }
      if (k === 'ArrowLeft' || k === 'ArrowRight') { store.seek(moveGrid(store.cue, k === 'ArrowRight' ? 1 : -1, fine)); return true; }
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        const t = (store.track + (k === 'ArrowDown' ? 1 : -1) + store.project.tracks.length) % store.project.tracks.length;
        store.deviceSlot = 0; store.page = 0; store.track = t;
        const under = arr.lanes[t]?.find((r) => r.startTick <= store.cue && regionEnd(r) > store.cue);
        if (under) store.selectRegion(t, under.id); else store.region = null;
        return true;
      }
      if (k === 'Home') { store.seek(0); return true; }
      if (k === 'Enter' && e.shiftKey) {
        // Placing moves the cue on, never the playback.
        if (store.placeScene(store.scene, store.cue)) store.setCue(store.cue + Math.max(...store.project.tracks.map((t) => t.slots[store.scene]?.lengthTicks ?? 0)));
        else store.flash(`scene ${store.project.scenes[store.scene]?.name ?? ''} is empty`);
        return true;
      }
      if (k === 'Enter') {
        const t = store.selectedTrack;
        if (store.placeClip(store.track, store.scene, store.cue)) store.setCue(regionEnd(store.selectedRegion!));
        else store.flash(`${t.name}: slot ${store.scene + 1} is empty`);
        return true;
      }
      if ((k === 'Backspace' || k === 'Delete') && autoSel && autoVisible(autoSel)) { store.removeAutoPoint(autoSel.device, autoSel.param, autoSel.tick); autoSel = null; return true; }
      if (k === 'Backspace' || k === 'Delete') { store.deleteRegion(); return true; }
      if (k.toLowerCase() === 'l' && !e.altKey) { store.loopSelection(); return true; }
      if (e.metaKey || e.ctrlKey) {
        if (e.code === 'Equal' || e.code === 'Minus') {
          const f = e.code === 'Equal' ? 1 : -1;
          if (e.shiftKey) zoomY(f > 0 ? 1.3 : 1 / 1.3); else zoomX(f > 0 ? 1.5 : 1 / 1.5);
          return true;
        }
        if (e.code === 'Digit0') { fit(); return true; }
        const c = k.toLowerCase();
        if (c === 'd') { store.duplicateRegion(); return true; }
        if (c === 'c') { store.copyRegion(); return true; }
        if (c === 'x') { store.cutRegion(); return true; }
        if (c === 'v') { store.pasteRegion(); return true; }
      }
      return false;
    };
    return () => { delete store.keyHandlers.centre; };
  });

  // ---------------------------------------------------------------- tempo row

  const tempo = $derived(arr.tempo ?? []);
  /** A tempo point being dragged (preview), written on release. */
  let tempoDrag = $state<{ from: number; to: number } | null>(null);
  let tempoEdit = $state<number | null>(null);
  const tempoShown = $derived(tempoDrag ? tempo.map((p) => (p.tick === tempoDrag!.from ? { ...p, tick: tempoDrag!.to } : p)).sort((a, b) => a.tick - b.tick) : tempo);
  const barOf = musicalBar;
  const rampLabel = (p: TempoPoint) => (p.ramp ? ` · RAMP ${Math.round((meter.bar(p.tick + p.ramp) - meter.bar(p.tick)) * 100) / 100} BARS` : '');

  function tempoRowClick(e: MouseEvent) {
    if (e.button !== 0 || e.altKey) return;
    const at = meter.floor(tickAt(e.clientX));
    if (tempo.some((p) => p.tick === at)) return;
    store.addTempo(at);
  }

  function tempoPointer(e: PointerEvent, p: TempoPoint) {
    if (e.button !== 0 || e.ctrlKey) return;
    e.stopPropagation();
    if (e.altKey) { store.removeTempo(p.tick); return; }
    // Window listeners: the point's element is re-keyed by tick while it moves.
    const t0 = tickAt(e.clientX);
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!ev.buttons) return;
      if (!moved && Math.abs(ev.clientX - e.clientX) < 4) return;
      moved = true;
      tempoDrag = { from: p.tick, to: snapTick(p.tick + tickAt(ev.clientX) - t0, ev.shiftKey) };
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', () => {
      window.removeEventListener('pointermove', move);
      const d = tempoDrag;
      tempoDrag = null;
      if (moved && d && d.to !== d.from) store.moveTempo(d.from, d.to);
    }, { once: true });
  }

  function tempoMenu(e: MouseEvent, p: TempoPoint) {
    openMenu(store, e, `tempo · bar ${barOf(p.tick)} · ♩ ${p.bpm}`, [
      { label: 'Jump', on: !p.ramp, run: () => store.setTempoRamp(p.tick, 0) },
      { label: 'Ramp', row: [1, 2, 4, 8].map((n) => ({ label: `${n}`, title: `ramp over ${n} bar${n === 1 ? '' : 's'}`, on: p.ramp === meter.tick(meter.bar(p.tick) + n) - p.tick, run: () => store.setTempoRamp(p.tick, meter.tick(meter.bar(p.tick) + n) - p.tick) })) },
      { label: 'Type BPM', hint: 'dbl-click', run: () => (tempoEdit = p.tick) },
      SEP,
      { label: 'Remove', hint: '⌥-click', danger: true, run: () => store.removeTempo(p.tick) },
    ]);
  }

  function tempoRowMenu(e: MouseEvent) {
    const at = meter.floor(tickAt(e.clientX));
    openMenu(store, e, `tempo · bar ${barOf(at)}`, [
      { label: `Add tempo point (♩ ${store.tempoAt(at)})`, hint: 'click', run: () => store.addTempo(at) },
    ]);
  }

  function tempoTyped(tick: number, v: string) {
    tempoEdit = null;
    const n = Number(v);
    if (v.trim() && Number.isFinite(n)) store.setTempo(tick, n);
  }

  // ---------------------------------------------------------------- automation lanes

  /** The selected automation point (⌫ deletes it). */
  let autoSel = $state<{ device: string; param: string; tick: number } | null>(null);
  let autoDrag = $state<{ device: string; param: string; from: number; to: AutoPoint } | null>(null);
  const AUTO_ROW = 64;
  const allShown = $derived(store.allAutoShown);
  const everyShown = $derived(store.everyAutomatedShown);
  /** The + TRACK / + GROUP row under the last track, while there is room for one. */
  const addRow = $derived(store.project.tracks.length < MAX_TRACKS ? ' 24px' : '');
  const groupColor = (i: number) => { const o = store.project.tracks[i]?.output; return o ? store.project.tracks.find((x) => x.id === o && x.group)?.color : undefined; };
  const trackRow = $derived(zoom.trackH ? `${zoom.trackH}px` : 'minmax(26px, 1fr)');
  const trackRows = $derived(store.project.tracks.map((t) => `${trackRow}${(store.autoShown[t.id] ?? []).map(() => ` ${AUTO_ROW}px`).join('')}`).join(' '));
  /** The open lane picker: which track, which lane it re-points (null: it adds one), and the button it hangs from. */
  let picker = $state<{ track: number; lane: AutoSel | null; anchor: DOMRect } | null>(null);
  function openPicker(e: MouseEvent, track: number, lane: AutoSel | null) {
    e.stopPropagation();
    const anchor = (e.currentTarget as HTMLElement).getBoundingClientRect();
    picker = picker && picker.track === track && picker.lane?.device === lane?.device && picker.lane?.param === lane?.param ? null : { track, lane, anchor };
  }
  const specOf = (i: number, sel: AutoSel) => { const l = store.automatable(i, true); const o = l.find((x) => x.device === sel.device && x.param === sel.param); return o ? { ...o, name: paramLabel(l, o) } : undefined; };

  function laneInfo(i: number, sel: AutoSel) {
    const spec = specOf(i, sel);
    const pts = autoLane(arr, sel.device, sel.param)?.points ?? [];
    const d = autoDrag && autoDrag.device === sel.device && autoDrag.param === sel.param ? autoDrag : null;
    const shown = d ? [...pts.filter((p) => p.tick !== d.from && p.tick !== d.to.tick), d.to].sort((a, b) => a.tick - b.tick) : pts;
    const min = spec?.min ?? Math.min(0, ...pts.map((p) => p.value));
    const max = spec && spec.max > spec.min ? spec.max : Math.max(min + 1, ...pts.map((p) => p.value));
    const y = (v: number) => 0.1 + 0.8 * (1 - (v - min) / (max - min));
    const line = shown.length ? [`0,${y(autoValue(shown, 0))}`, ...shown.map((p) => `${p.tick},${y(p.value)}`), `${total},${y(shown[shown.length - 1]!.value)}`].join(' ') : '';
    return { ...sel, spec, min, max, y, shown, line };
  }

  function autoAt(e: { clientX: number; clientY: number }, el: HTMLElement, min: number, max: number, fine: boolean): AutoPoint {
    const r = el.getBoundingClientRect();
    const g = fine ? TICKS_PER_STEP / 4 : TICKS_PER_STEP;
    const tick = Math.max(0, Math.round(tickAt(e.clientX) / g) * g);
    const u = Math.min(1, Math.max(0, (0.9 - (e.clientY - r.top) / r.height) / 0.8));
    const v = min + u * (max - min);
    return { tick, value: Math.round(v * 1000) / 1000 };
  }

  function autoLanePointer(e: PointerEvent, i: number, sel: AutoSel) {
    const L = laneInfo(i, sel);
    if (!L || e.button !== 0 || e.ctrlKey) return;
    const p = autoAt(e, e.currentTarget as HTMLElement, L.min, L.max, e.shiftKey);
    store.track = i;
    store.addAutoPoint(L.device, L.param, p);
    autoSel = { device: L.device, param: L.param, tick: p.tick };
  }

  function autoPointPointer(e: PointerEvent, i: number, sel: AutoSel, p: AutoPoint) {
    const L = laneInfo(i, sel);
    if (!L || e.button !== 0 || e.ctrlKey) return;
    e.stopPropagation();
    store.track = i;
    if (e.altKey) { store.removeAutoPoint(L.device, L.param, p.tick); autoSel = null; return; }
    autoSel = { device: L.device, param: L.param, tick: p.tick };
    const lane = (e.currentTarget as HTMLElement).parentElement as HTMLElement;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!ev.buttons) return;
      if (!moved && Math.abs(ev.clientX - e.clientX) < 3 && Math.abs(ev.clientY - e.clientY) < 3) return;
      moved = true;
      autoDrag = { device: L.device, param: L.param, from: p.tick, to: autoAt(ev, lane, L.min, L.max, ev.shiftKey) };
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', () => {
      window.removeEventListener('pointermove', move);
      const d = autoDrag;
      autoDrag = null;
      if (moved && d) { store.moveAutoPoint(d.device, d.param, d.from, d.to); autoSel = { device: d.device, param: d.param, tick: d.to.tick }; }
    }, { once: true });
  }

  /** Whether a (module, param) lane is on screen: a hidden lane's selected point is never deleted by ⌫. */
  const autoVisible = (x: AutoSel) => Object.values(store.autoShown).some((ls) => ls.some((s) => s.device === x.device && s.param === x.param));

  /** Right-click on an automation lane (or one of its points). */
  function autoLaneMenu(e: MouseEvent, i: number, sel: AutoSel, p?: AutoPoint) {
    const L = laneInfo(i, sel);
    const t = store.project.tracks[i]!;
    store.track = i;
    if (p) autoSel = { device: L.device, param: L.param, tick: p.tick };
    const all = store.automatable(i, true);
    const others = all.filter((o) => !store.laneShown(i, o) && (autoLane(arr, o.device, o.param)?.points.length ?? 0) > 0);
    const many = store.lanesOf(i).length > 1;
    openMenu(store, e, `automation · ${t.name} · ${L.spec ? `${L.spec.module} · ${L.spec.name}` : L.param}`, [
      p ? { label: `Delete point (${fmtVal(p.value, L)})`, hint: '⌥CLICK', danger: true, run: () => { store.removeAutoPoint(L.device, L.param, p.tick); autoSel = null; } } : null,
      p ? SEP : null,
      ...others.slice(0, 6).map((o) => ({ label: `Also show ${o.module} · ${paramLabel(all, o)}`, hint: '●', run: () => { store.showAutomation(i, true, { device: o.device, param: o.param }); autoSel = null; } })),
      others.length > 1 ? { label: `Show all ${t.name}'s automated lanes`, run: () => store.showAutomated(i, true) } : null,
      others.length ? SEP : null,
      { label: 'Hide this lane', hint: '×', run: () => { store.hideAutoLane(i, sel); autoSel = null; } },
      many ? { label: 'Only this lane', run: () => { store.onlyAutoLane(i, sel); autoSel = null; } } : null,
      { label: 'Clear this lane', danger: true, run: L.shown.length ? () => { store.clearAutomation(L.device, L.param); autoSel = null; } : undefined },
      SEP,
      ...automationMenu(store, i),
    ]);
  }

  const fmtVal = (v: number, sel: AutoSel) => fmtAutoValue(sel.device, sel.param, v);

  const playhead = $derived(store.songTick);
  // At song scale the line can take many frames to move a single physical pixel. Snap just the
  // drawing so both playheads can stay still between pixels without quantizing follow or seek.
  const playheadX = $derived.by(() => {
    const scale = window.devicePixelRatio || 1;
    return Math.round(((playhead ?? 0) / BAR) * barPx * scale) / scale;
  });
  const loopShown = $derived(loopDrag ? { startTick: loopDrag.a, endTick: loopDrag.b, on: true } : loop);
</script>

<div class="tlwrap">
<div class="tlbar">
  <div class="zoom" role="toolbar" aria-label="Timeline zoom">
    <span class="zl" title="Bars across: ⌘-wheel or pinch over the lanes · ⌘= ⌘-">↔</span>
    <button data-zoom-out-x title="Zoom out across (⌘-)" aria-label="Zoom out across" disabled={barPx <= minPx + 0.01} onclick={() => zoomX(1 / 1.5)}>−</button>
    <button data-zoom-in-x title="Zoom in across (⌘=)" aria-label="Zoom in across" disabled={barPx >= MAX_BAR_PX} onclick={() => zoomX(1.5)}>+</button>
    <span class="zl" title="Track height: ⌥-wheel, or ⌘-wheel over the track names · ⌘⇧= ⌘⇧-">↕</span>
    <button data-zoom-out-y title="Shorter tracks (⌘⇧-)" aria-label="Shorter tracks" onclick={() => zoomY(1 / 1.3)}>−</button>
    <button data-zoom-in-y title="Taller tracks (⌘⇧=)" aria-label="Taller tracks" onclick={() => zoomY(1.3)}>+</button>
    <button class="fit" data-zoom-fit class:on={zoom.barPx === null && zoom.trackH === null} title="Fit the song to the pane (⌘0)" onclick={fit}>FIT</button>
    <button class="follow" data-follow class:on={zoom.follow} aria-pressed={zoom.follow} title="Follow the playhead while playing (scrolling by hand lets go)" onclick={() => (zoom.follow = !zoom.follow)}>FOLLOW</button>
  </div>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="overview" bind:this={overview} data-overview onpointerdown={overviewPointer} title="The whole song: drag the window to move around, click to jump">
    <svg viewBox={`0 0 ${ovTotal} ${rowsTotal}`} preserveAspectRatio="none" aria-hidden="true">
      {#if loop.on}<rect class="ovloop" x={loop.startTick} y="0" width={loop.endTick - loop.startTick} height={rowsTotal} />{/if}
      {#each store.project.tracks as t, i (t.id)}
        {#each arr.lanes[i] ?? [] as r (r.id)}<rect x={r.startTick} y={i + 0.12} width={r.lengthTicks} height="0.76" fill={t.color} />{/each}
      {/each}
      {#each arr.markers as m (m.tick)}<line class="ovmk" x1={m.tick} x2={m.tick} y1="0" y2={rowsTotal} vector-effect="non-scaling-stroke" />{/each}
      <line class="ovcue" x1={store.cue} x2={store.cue} y1="0" y2={rowsTotal} vector-effect="non-scaling-stroke" />
    </svg>
    <!-- Move both playheads independently of the song artwork. Updating the SVG or grid layout every
         animation frame makes Chromium revisit thousands of stationary notes during playback. -->
    {#if playhead !== null}<span class="ovph" style:transform={`translateX(${(playheadX / (bars * barPx)) * 100}%)`}></span>{/if}
    <span class="ovwin" data-overview-window style:left={`${(visTick.from / ovTotal) * 100}%`} style:width={`${(Math.min(visTick.to, ovTotal) - visTick.from) / ovTotal * 100}%`}
      style:top={`${(visRows.from / rowsTotal) * 100}%`} style:height={`${((visRows.to - visRows.from) / rowsTotal) * 100}%`}></span>
  </div>
  <div class="where" data-where title="What's on screen">
    <span>BARS <b>{musicalBar(visTick.from)}–{Math.min(Math.ceil(meter.bar(total)) - 1, Math.ceil(meter.bar(visTick.to)) - 1)}</b> / {musicalBars}</span>
    <button class="meter-btn" title="Edit the time signature at the cue" aria-expanded={meterEdit !== null}
      onclick={() => meterEdit ? meterEdit = null : openMeter(musicalBar(store.cue))}>METER {meter.meter(store.cue).beats}/{meter.meter(store.cue).unit}</button>
    <span>TRACKS <b>{visRows.from + 1}–{visRows.to}</b> / {rowsTotal}</span>
    {#if playhead !== null && (playhead < visTick.from || playhead > visTick.to)}
      <button class="offscreen" data-playhead-off title="The playhead is off screen: show it" onclick={() => { zoom.follow = true; setScroll((playhead! / BAR) * barPx - viewW * 0.1); }}>{playhead < visTick.from ? '◂' : ''} ▶ {musicalBar(playhead)} {playhead > visTick.to ? '▸' : ''}</button>
    {/if}
  </div>
</div>
{#if meterEdit}
  <form class="meter-form" onsubmit={saveMeter} aria-label="Time signature">
    <label>From bar <input type="number" min="1" max="10000" required bind:value={meterEdit.bar} /></label>
    <label>Beats <input type="number" min="1" max="32" required bind:value={meterEdit.beats} /></label>
    <label>Note value <select bind:value={meterEdit.unit}>{#each METER_UNITS as unit}<option value={unit}>1/{unit}</option>{/each}</select></label>
    <label>Grouping <input type="text" bind:value={meterEdit.groups} placeholder="Auto" maxlength="64" title="Optional groups, e.g. 2+2+3" /></label>
    <button type="submit">SET</button>
    <button type="button" disabled={!arr.meter?.some((p) => p.bar === meterEdit?.bar)} onclick={() => { if (meterEdit) store.setMeter(meterEdit.bar); meterEdit = null; }}>REMOVE CHANGE</button>
    <button type="button" aria-label="Close meter editor" onclick={() => meterEdit = null}>×</button>
  </form>
{/if}
<div class="tl" bind:this={tl} onscroll={onScroll}>
  <div class="heads" style:grid-template-rows={`22px 18px 18px ${trackRows}${addRow}`}>
    <div class="corner">
      <button class="back" class:hot={store.overridden > 0 || store.grooveOnly} disabled={!store.liveRender && store.overridden === 0 && !store.grooveOnly}
        {...liveControl(store, store.grooveOnly ? 'Only GROOVE is playing: bring the song in from POS, every track on its timeline' : 'Every track a GROOVE launch took over plays the timeline again')}
        onclick={() => store.backToTimeline()}>↩ BACK TO TIMELINE</button>
    </div>
    <div class="tlabel" title="Tempo changes: click the row to add one">TEMPO</div>
    <div class="corner row">
      <button class="autoall" class:on={allShown} class:some={!allShown && Object.keys(store.autoShown).length > 0} aria-pressed={allShown} data-auto-all
        title={allShown ? 'Hide every automation lane (⇧A)' : 'Show a lane on every track (⇧A)'}
        onclick={() => store.showAllAutomation()}>{allShown ? '▾' : '▸'} AUTOMATION</button>
      <button class="autox every" class:on={everyShown} aria-pressed={everyShown} data-auto-every disabled={!(arr.automation ?? []).some((l) => l.points.length > 0)}
        title="Show every automated param as its own lane, side by side (⌥⇧A)" aria-label="Show every automated lane" onclick={() => store.showAutomated(null, true)}>≡</button>
      <button class="autox" data-auto-none disabled={!store.anyAutoShown} title="Hide every automation lane" aria-label="Hide every automation lane" onclick={() => store.showAllAutomation(false)}>✕</button>
      <button class="loopbtn" class:on={loop.on} aria-pressed={loop.on} title="Loop the brace (L loops the selected region)" onclick={() => store.toggleLoop()}>⟲ LOOP {musicalBar(loop.startTick)}–{musicalBar(loop.endTick)}</button>
    </div>
    {#each store.project.tracks as t, i (t.id)}
      {@const tv = store.tracks[i]}
      {@const groove = tv?.source === 'session'}
      {@const autoN = store.autoCount(i)}
      {@const gc = groupColor(i)}
      <div class="head" class:sel={store.track === i} class:group={t.group} class:member={!!gc} style:--g={gc} data-drop-track={i}>
        <button class="hname" data-menu onpointerdown={(e) => headDrag(e, i)} oncontextmenu={(e) => { store.track = i; openMenu(store, e, `track · ${t.name}`, trackMenu(store, i)); }} onclick={() => { store.track = i; store.region = null; store.deviceSlot = 0; store.page = 0; }}>
          <span class="bar" style:background={t.color}></span>{#if t.group}<span class="fold" title="Group: its tracks' strips mix into it">▸▤</span>{/if}<b>{t.name}</b>{#if store.freezing === t.id}<span class="frz" data-freezing={i}>FREEZING {Math.round((store.exportProgress ?? 0) * 100)}%<button class="frz-x" data-freeze-cancel title="Stop freezing: the track stays as it was" aria-label="Stop freezing" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); store.cancelRender(); }}>✕</button></span>{:else if t.frozen}<span class="frz" data-frozen={i} title="Frozen: plays its rendered audio; unfreeze to change it">❄</span>{/if}{#if store.armed === i}<span class="arm" data-armed={i}>●</span>{/if}
        </button>
        <button class="src" class:groove class:back={tv?.back && !store.liveRender} {...liveControl(store, groove ? 'Plays from GROOVE: click to hand it back to the timeline' : 'Plays from the timeline', groove)} aria-label={`${t.name} plays from ${groove ? 'GROOVE' : 'timeline'}`}
          onclick={() => { if (groove) store.backToTimeline(i); }}>{groove ? 'GROOVE' : 'TL'}</button>
        <button class="m" class:on={t.mute} aria-pressed={t.mute} aria-label={`Mute ${t.name}`} onclick={() => store.editTrack(i, (x) => ({ ...x, mute: !x.mute }))}>M</button>
        <button class="at" class:open={!!store.autoShown[t.id]} class:has={autoN > 0} style:--c={t.color} aria-pressed={!!store.autoShown[t.id]} aria-label={`${t.name} automation`}
          title={`${store.autoShown[t.id] ? 'Hide' : 'Show'} automation${autoN ? ` · ${autoN} param${autoN > 1 ? 's' : ''} automated` : ''}`} data-auto-toggle={i} data-auto-count={autoN} onclick={() => store.showAutomation(i)}>A</button>
      </div>
      {#each store.autoShown[t.id] ?? [] as sel, k (sel.device + sel.param)}
        {@const spec = specOf(i, sel)}
        {@const n = autoLane(arr, sel.device, sel.param)?.points.length ?? 0}
        {@const lanes = store.lanesOf(i).length}
        <div class="ahead" class:first={k === 0} style:--c={t.color} data-auto-head={i} data-auto-param={sel.param}>
          <div class="arow">
            <b>{k === 0 ? `↳ ${t.name}` : '↳'}</b>
            <span class="acount">{n ? `${n} pt${n > 1 ? 's' : ''}` : 'empty'}</span>
            {#if k === lanes - 1}<button class="ax" title="Add another lane under this one" aria-label={`Add a ${t.name} automation lane`} data-auto-add={i} onclick={(e) => openPicker(e, i, null)}>+</button>{/if}
            <button class="ax" title="Hide this lane" aria-label={`Hide the ${spec?.name ?? sel.param} lane`} data-auto-close onclick={() => { store.hideAutoLane(i, sel); autoSel = null; }}>×</button>
          </div>
          <button class="apick" class:auto={n > 0} class:open={picker?.track === i && picker.lane?.device === sel.device && picker.lane?.param === sel.param}
            aria-label={`${t.name} automation param`} aria-haspopup="listbox" data-auto-pick={i} title="Pick the param this lane draws (type to filter)"
            onclick={(e) => openPicker(e, i, sel)}>
            <span class="pm">{spec?.module ?? '?'}</span><span class="pn">{spec?.name ?? sel.param}</span><span class="caret">▾</span>
          </button>
        </div>
      {/each}
    {/each}
    {#if addRow}
      <div class="addrow"><button class="add" title="Add a track after the selected one" onclick={() => store.addTrack()}>+ TRACK</button><button class="add" title="Add a group: tracks routed into it mix together" onclick={() => store.addTrack({ group: true })}>+ GROUP</button></div>
    {/if}
  </div>

  <div class="area" bind:this={area} style:--bars={bars} style:--grid={`${gridStep * barPx}px`} style:--major={`${gridStep * 4 * barPx}px`} style:--beat={beatPx ? `${beatPx}px` : null} class:beats={beatPx > 0} class:mixed
    style:width={`${bars * barPx}px`} data-total={total} data-bar-px={barPx} style:grid-template-rows={`22px 18px 18px ${trackRows}${addRow}`}>
    <div class="ruler" role="slider" tabindex="-1" aria-label="Song position: click to move, drag to set the loop" aria-valuemin={0} aria-valuemax={total} aria-valuenow={store.cue} onpointerdown={rulerPointer}>
      {#each gridLines.labels as mark (mark.bar)}
        <span class="bn" class:major={(mark.bar - 1) % (rulerStep * 4) === 0} style:left={pct(mark.tick)}>
          {mark.bar}{#if mark.signature} <button type="button" class="signature" onpointerdown={(e) => e.stopPropagation()} onclick={() => openMeter(mark.bar)} aria-label={`Edit ${mark.signature} at bar ${mark.bar}`}>{mark.signature}</button>{/if}
        </span>
      {/each}
      <button class="brace" class:off={!loopShown.on} style:left={pct(loopShown.startTick)} style:width={pct(loopShown.endTick - loopShown.startTick)}
        aria-label={`Loop ${loop.on ? 'on' : 'off'}`} title="Click: loop on/off · drag the ruler to set it" onpointerdown={(e) => e.stopPropagation()} onclick={() => store.toggleLoop()}></button>
    </div>
    {#if mixed}
      <svg class="meter-grid" viewBox={`0 0 ${total} 1`} preserveAspectRatio="none" aria-hidden="true">
        <path class="subdivision" d={gridLines.paths.subdivisions} vector-effect="non-scaling-stroke" />
        <path class="pulse" d={gridLines.paths.pulses} vector-effect="non-scaling-stroke" />
        <path class="downbeat" d={gridLines.paths.bars} vector-effect="non-scaling-stroke" />
      </svg>
    {/if}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="tempo" data-tempo-row onclick={tempoRowClick} oncontextmenu={tempoRowMenu}>
      {#if !tempoShown.length || tempoShown[0]!.tick > 0}<span class="tbase" title="The project tempo (BPM chip)">♩ {store.project.bpm}</span>{/if}
      {#each tempoShown as p, j (p.tick)}
        {@const next = tempoShown[j + 1]?.tick ?? total}
        {#if tempoEdit === p.tick}
          <!-- svelte-ignore a11y_autofocus -->
          <input class="tin" style:left={pct(p.tick)} type="number" min="20" max="300" step="0.01" value={p.bpm} autofocus aria-label="Tempo BPM"
            onclick={(e) => e.stopPropagation()} onpointerdown={(e) => e.stopPropagation()}
            onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') tempoTyped(p.tick, e.currentTarget.value); if (e.key === 'Escape') tempoEdit = null; }}
            onblur={(e) => { if (tempoEdit === p.tick) tempoTyped(p.tick, e.currentTarget.value); }} />
        {:else}
          <span class="tsec" class:ramp={!!p.ramp} style:left={pct(p.tick)} style:width={pct(next - p.tick)}></span>
          <button class="tp" class:dragging={tempoDrag?.to === p.tick} style:left={pct(p.tick)}
            data-tempo-point={p.tick} data-menu title="Drag: move · double-click: type BPM · ⌥click: remove · right-click: ramp"
            onpointerdown={(e) => tempoPointer(e, p)} onclick={(e) => e.stopPropagation()} ondblclick={(e) => { e.stopPropagation(); tempoEdit = p.tick; }} oncontextmenu={(e) => tempoMenu(e, p)}>♩ {p.bpm}{rampLabel(p)}</button>
        {/if}
      {/each}
    </div>
    <div class="markers">
      {#each arr.markers as m (m.tick)}
        <button class="mk" style:left={pct(m.tick)} title="Click: go here · ⌥click: remove" onclick={(e) => (e.altKey ? store.removeMarker(m.tick) : store.seek(m.tick))}>▸ {m.name}</button>
      {/each}
    </div>
    {#each store.project.tracks as t, i (t.id)}
      {@const tv = store.tracks[i]}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      {#if t.group}
        <div class="lane grp" class:sel={store.track === i} style:--c={t.color} data-lane={i} aria-label={`${t.name}: a group has no regions`}></div>
      {:else}
      <div class="lane" class:dim={tv?.source === 'session'} class:sel={store.track === i} class:frozen={!!t.frozen} style:--c={t.color} data-lane={i} class:filedrop={fileLane === i} onclick={(e) => laneClick(e, i)} oncontextmenu={(e) => laneMenu(e, i)}
        ondragover={(e) => { if (carriesFiles(e)) { e.preventDefault(); e.stopPropagation(); fileLane = i; } }} ondragleave={() => { if (fileLane === i) fileLane = null; }} ondrop={(e) => laneFileDrop(e, i)}>
        {#each arr.lanes[i] ?? [] as r (r.id)}
          {@const d = drag?.id === r.id && !(drag.move && (drag.copy || drag.lane !== i)) ? drag : null}
          {@const shown = d ? { ...r, startTick: d.start, lengthTicks: d.length, offsetTicks: d.offset } : r}
          {@const clip = store.regionClip(i, r)}
          <button class="rg" class:selected={store.region?.id === r.id} class:missing={!clip} class:dragging={!!d}
            style:left={pct(shown.startTick)} style:width={pct(shown.lengthTicks)}
            aria-label={`${t.name} region ${clip?.name ?? 'empty slot'} at bar ${musicalBar(shown.startTick)}`}
            title={`${clip?.name ?? `slot ${r.slot + 1} empty`} · bars ${Math.round(meter.bar(shown.startTick) * 100) / 100}–${Math.round(meter.bar(regionEnd(shown)) * 100) / 100} (${Math.round((meter.bar(regionEnd(shown)) - meter.bar(shown.startTick)) * 100) / 100} bar${shown.lengthTicks === BAR ? '' : 's'}) · ${t.name}`}
            data-menu onpointerdown={(e) => regionPointer(e, i, r)} onclick={(e) => e.stopPropagation()} oncontextmenu={(e) => regionMenu(e, i, r)}
            ondblclick={(e) => { e.stopPropagation(); store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true } })); store.focus = 'bottom'; }}>
            <span class="rn" style:padding-left={namePad(shown)}>{clip?.name ?? `slot ${r.slot + 1} empty`}{#if r.clip}<span class="local-clip" title="Timeline clip"> ◆</span>{/if}</span>
            <svg class="notes" viewBox={`0 0 ${shown.lengthTicks} 1`} preserveAspectRatio="none" aria-hidden="true">
              <!-- Leave every region in the grid for editing and navigation. Only build the note
                   previews in and just beyond the viewport when opening or scrolling the timeline. -->
              {#if viewW > 0 && i >= visRows.from - 1 && i <= visRows.to && shown.startTick < visTick.to + BAR && regionEnd(shown) > visTick.from - BAR}
                {@const mk = marks(i, shown)}
                {#each mk.loops as x (x)}<rect class="lp" x={x} y="0" width={shown.lengthTicks / 400} height="1" />{/each}
                {#each mk.notes as n, j (j)}<rect x={n.x} y={n.y * 0.86} width={n.w} height="0.14" />{/each}
              {/if}
            </svg>
          </button>
        {/each}
        {#if drag && drag.move && (drag.copy || drag.lane !== drag.track) && drag.lane === i}
          {@const src = store.project.tracks[drag.track]?.slots[arr.lanes[drag.track]?.find((x) => x.id === drag?.id)?.slot ?? -1]}
          <span class="rg ghost" style:left={pct(drag.start)} style:width={pct(drag.length)} style:--c={store.project.tracks[drag.track]?.color} data-region-ghost>
            <span class="rn">{src?.name ?? ''}</span>
            <span class="gtip">{drag.copy ? '⌥ COPY' : 'MOVE'} → bar {musicalBar(drag.start)}{drag.lane !== drag.track ? ` · ${t.name}` : ''}</span>
            {#if drag.copy}<b class="plus">+</b>{/if}
          </span>
        {/if}
        {#each store.openTakes.filter((k) => k.track === i) as k (k.startTick)}
          <span class="take" style:left={pct(k.startTick)} style:width={pct(k.lengthTicks)}>● {t.slots[k.slot]?.name ?? ''}</span>
        {/each}
      </div>
      {/if}
      {#each store.autoShown[t.id] ?? [] as sel (sel.device + sel.param)}
        {@const L = laneInfo(i, sel)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="alane" style:--c={t.color} data-auto-lane={i} data-auto-param={sel.param} onpointerdown={(e) => autoLanePointer(e, i, sel)} oncontextmenu={(e) => autoLaneMenu(e, i, sel)}>
          <span class="atag">{L.spec ? `${L.spec.module} · ${L.spec.name}` : L.param}</span>
          <svg viewBox={`0 0 ${total} 1`} preserveAspectRatio="none" aria-hidden="true">
            {#if L.line}<polyline points={L.line} vector-effect="non-scaling-stroke" />{/if}
          </svg>
          {#each L.shown as p (p.tick)}
            <button class="ap" class:sel={autoSel?.device === L.device && autoSel.param === L.param && autoSel.tick === p.tick} style:left={pct(p.tick)} style:top={`${L.y(p.value) * 100}%`}
              data-auto-point={p.tick} aria-label={`${L.spec?.name ?? L.param} ${fmtVal(p.value, L)} at bar ${Math.round(meter.bar(p.tick) * 100) / 100}`} title={`${fmtVal(p.value, L)} · ⌥click: remove`}
              data-menu onpointerdown={(e) => autoPointPointer(e, i, sel, p)} oncontextmenu={(e) => autoLaneMenu(e, i, sel, p)}></button>
          {/each}
        </div>
      {/each}
    {/each}
    {#if addRow}<div class="lane addpad" aria-hidden="true"></div>{/if}
    {#if loopShown.on}<span class="loopzone" style:left={pct(loopShown.startTick)} style:width={pct(loopShown.endTick - loopShown.startTick)}></span>{/if}
    <span class="cue" style:left={pct(store.cue)}></span>
    {#if playhead !== null}<span class="playhead" style:transform={`translateX(${playheadX}px)`}></span>{/if}
  </div>
</div>
</div>
{#if picker}
  <ParamPicker {store} track={picker.track} lane={picker.lane} anchor={picker.anchor} onclose={() => { picker = null; autoSel = null; }} />
{/if}

<style>
  .tlwrap { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
  /* Zoom controls, the whole-song overview with the view's window on it, and what's on screen. */
  .tlbar { flex-shrink: 0; display: flex; align-items: stretch; height: 30px; border-bottom: 1px solid var(--line); background: var(--ground); font-family: var(--mono); user-select: none; }
  .zoom { width: 190px; flex-shrink: 0; box-sizing: border-box; display: flex; align-items: center; gap: 2px; padding: 0 5px; border-right: 1px solid var(--line); }
  .zoom button { height: 18px; min-width: 18px; border: 0; border-radius: 2px; padding: 0 4px; background: #1C1C22; color: var(--muted); font: 800 10px var(--mono); }
  .zoom button:hover:not(:disabled) { color: var(--text); background: #2A2A33; }
  .zoom button:disabled { color: #3A3A44; }
  .zoom .zl { color: #5A5A66; font: 800 10px var(--mono); padding: 0 1px 0 3px; }
  .zoom .fit, .zoom .follow { font-size: 8.5px; letter-spacing: 0.04em; }
  .zoom .fit { margin-left: 3px; }
  .zoom .fit.on { color: var(--text); box-shadow: inset 0 0 0 1px #3A3A44; }
  .zoom .follow.on { color: var(--cyan, #3DD6F5); box-shadow: inset 0 0 0 1px var(--cyan, #3DD6F5); }
  .overview { position: relative; flex: 1; min-width: 0; margin: 3px 6px; background: #0A0A0C; border: 1px solid #1C1C22; border-radius: 2px; cursor: pointer; overflow: hidden; }
  .overview svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  .overview rect { fill-opacity: 0.75; }
  .overview .ovloop { fill: rgba(255, 107, 26, 0.12); fill-opacity: 1; }
  .overview .ovmk { stroke: #4A4A55; stroke-width: 1; }
  .overview .ovcue { stroke: #8A8A96; stroke-width: 1; stroke-dasharray: 2 2; }
  .ovph { position: absolute; inset: 0; border-left: 1.5px solid var(--text); pointer-events: none; will-change: transform; }
  .ovwin { position: absolute; box-sizing: border-box; min-width: 4px; border: 1px solid var(--text); border-radius: 2px; background: rgba(255, 255, 255, 0.08); box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.35); cursor: grab; pointer-events: none; }
  .where { flex-shrink: 0; display: flex; align-items: center; gap: 10px; padding: 0 8px; font: 700 9px var(--mono); letter-spacing: 0.06em; color: #6A6A76; white-space: nowrap; }
  .where b { color: var(--text); font-weight: 800; }
  .offscreen { height: 18px; border: 0; border-radius: 2px; padding: 0 6px; background: var(--text); color: var(--ground); font: 800 9px var(--mono); animation: blink 1s steps(2) infinite; }
  /* Scrolls both ways once zoom (or a long song, or automation lanes) makes it bigger than the pane: the track
     names stay pinned left, ruler, tempo and markers stay pinned top. */
  .tl { flex: 1; min-height: 0; display: flex; align-items: flex-start; overflow: auto; overscroll-behavior: contain; font-family: var(--mono); font-size: 11px; user-select: none; scrollbar-color: #3A3A44 #0C0C0F; }
  .tl::-webkit-scrollbar { width: 10px; height: 10px; }
  .tl::-webkit-scrollbar-track { background: #0C0C0F; }
  .tl::-webkit-scrollbar-thumb { background: #3A3A44; border-radius: 5px; border: 2px solid #0C0C0F; }
  .tl::-webkit-scrollbar-thumb:hover { background: #5A5A66; }
  .tl::-webkit-scrollbar-corner { background: #0C0C0F; }
  .heads { position: sticky; left: 0; z-index: 8; width: 190px; flex-shrink: 0; display: grid; grid-template-columns: minmax(0, 1fr); min-height: 100%; border-right: 1px solid var(--line); background: var(--ground); box-shadow: 4px 0 6px -4px rgba(0, 0, 0, 0.8); }
  .area { position: relative; flex: none; display: grid; min-height: 100%; overflow: clip; }
  .heads > :nth-child(1), .ruler { position: sticky; top: 0; z-index: 5; }
  .heads > :nth-child(2), .tempo { position: sticky; top: 22px; z-index: 5; }
  .heads > :nth-child(3), .markers { position: sticky; top: 40px; z-index: 5; }
  .corner { display: flex; flex-direction: column; justify-content: center; gap: 2px; padding: 0 6px; background: var(--ground); border-bottom: 1px solid #1C1C22; }
  .tlabel { display: flex; align-items: center; padding: 0 8px; font: 800 9px var(--mono); letter-spacing: 0.12em; color: var(--yellow); background: #0F0F12; border-bottom: 1px solid #1C1C22; }
  .tempo { background: #0F0F12; border-bottom: 1px solid #1C1C22; overflow: hidden; cursor: copy; }
  .tbase { position: absolute; left: 3px; top: 2px; height: 14px; font: 700 9px/14px var(--mono); color: #5A5A66; pointer-events: none; }
  .tsec { position: absolute; top: 1px; height: 16px; border-left: 2px solid var(--yellow); background: rgba(255, 210, 31, 0.05); pointer-events: none; }
  .tsec.ramp { border: 1px solid var(--yellow); border-left-width: 2px; background: rgba(255, 210, 31, 0.12); }
  .tp { position: absolute; top: 1px; height: 16px; padding: 0 5px 0 7px; border: 0; border-radius: 0; background: transparent; font: 800 9px var(--mono); color: var(--yellow); white-space: nowrap; text-align: left; cursor: grab; z-index: 1; }
  .tp:hover { background: rgba(255, 210, 31, 0.24); }
  .tp.dragging { cursor: grabbing; outline: 1px dashed var(--yellow); }
  .tin { position: absolute; top: 1px; height: 16px; width: 64px; z-index: 3; border: 1px solid var(--yellow); border-radius: 2px; background: var(--ground); color: var(--yellow); font: 800 10px var(--mono); padding: 0 4px; }
  .at { position: relative; border: 0; border-radius: 2px; padding: 1px 4px; font: 800 8.5px var(--mono); background: #22222A; color: var(--muted); flex-shrink: 0; }
  .at.has { color: var(--text); box-shadow: inset 0 -2px 0 var(--c); }
  .at.open { background: var(--c); color: var(--ground); box-shadow: none; }
  .ahead { display: flex; flex-direction: column; justify-content: center; gap: 4px; padding: 0 6px 0 10px; min-width: 0; overflow: hidden; background: #0C0C0F; border-bottom: 1px solid #17171C; box-shadow: inset 3px 0 0 color-mix(in srgb, var(--c) 45%, transparent); }
  .arow { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .arow b { flex: 1; min-width: 0; font: 800 9px var(--mono); letter-spacing: 0.08em; color: var(--c); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .acount { font: 700 8.5px var(--mono); color: #5A5A66; white-space: nowrap; }
  .ax { width: 15px; height: 15px; flex-shrink: 0; border: 0; border-radius: 2px; padding: 0; background: #1C1C22; color: var(--muted); font: 800 11px/15px var(--mono); }
  .ax:hover { background: var(--c); color: var(--ground); }
  .apick { display: flex; align-items: center; gap: 5px; width: 100%; height: 20px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); color: var(--text); padding: 0 4px 0 6px; text-align: left; font: 700 9.5px var(--mono); min-width: 0; }
  .apick:hover, .apick.open { border-color: var(--c); }
  .apick.auto { border-left: 3px solid var(--c); }
  .apick .pm { flex-shrink: 0; max-width: 52px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #6A6A76; }
  .apick.auto .pm { color: var(--c); }
  .apick .pn { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .apick .caret { color: #6A6A76; font-size: 8px; }
  .atag { position: absolute; left: 4px; top: 3px; z-index: 1; padding: 0 4px; border-radius: 2px; background: rgba(10, 10, 12, 0.8); color: var(--c); font: 800 8.5px/13px var(--mono); pointer-events: none; white-space: nowrap; }
  .alane { position: relative; border-bottom: 1px solid #17171C; background: #0A0A0C; background-image: linear-gradient(90deg, #17171C 1px, transparent 1px); background-size: var(--grid) 100%; cursor: crosshair; }
  .alane svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .alane polyline { fill: none; stroke: var(--c); stroke-width: 2; }
  .ap { position: absolute; width: 9px; height: 9px; margin: -4.5px 0 0 -4.5px; padding: 0; border: 2px solid var(--c); border-radius: 0; background: var(--ground); cursor: grab; z-index: 2; }
  .ap.sel { background: var(--c); box-shadow: 0 0 0 1px var(--text); }
  .corner button { height: 16px; border: 0; border-radius: 2px; font: 800 8.5px var(--mono); letter-spacing: 0.02em; white-space: nowrap; overflow: hidden; }
  .back { background: #1C1C22; color: var(--muted); }
  .back.hot { background: var(--orange); color: var(--ground); }
  .loopbtn { background: #1C1C22; color: var(--muted); }
  .corner.row { flex-direction: row; align-items: center; gap: 3px; padding: 0 4px; }
  .corner.row button { flex: 1 1 auto; min-width: 0; padding: 0 4px; }
  .autoall { background: #1C1C22; color: var(--muted); }
  .autoall.on { color: var(--text); box-shadow: inset 0 0 0 1px var(--text); }
  .autoall.some { color: var(--text); }
  .corner.row .autox { flex: 0 0 auto; width: 16px; padding: 0; background: #1C1C22; color: var(--muted); font-size: 10px; }
  .corner.row .autox:hover:not(:disabled) { color: var(--text); background: #2A2A33; }
  .corner.row .autox:disabled { color: #3A3A44; }
  .autox.every.on { color: var(--text); box-shadow: inset 0 0 0 1px var(--text); }
  .loopbtn.on { color: var(--orange); box-shadow: inset 0 0 0 1px var(--orange); }
  .head { display: flex; align-items: center; gap: 3px; padding: 0 5px 0 0; border-bottom: 1px solid #17171C; background: #0F0F12; min-width: 0; }
  .head.sel { background: #16161B; }
  .hname { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; align-self: stretch; border: 0; background: none; padding: 0 0 0 6px; text-align: left; }
  .head.group { background: color-mix(in srgb, var(--c, #22222A) 10%, #0F0F12); }
  .head.member .hname { padding-left: 14px; box-shadow: inset 3px 0 0 var(--g); }
  .fold { flex-shrink: 0; font: 800 10px var(--mono); color: var(--muted); }
  .frz-x { margin-left: 3px; padding: 0 2px; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
  .frz-x:hover { color: var(--text, #fff); }
  .frz { flex-shrink: 0; padding: 0 3px; border-radius: 2px; background: var(--ground); color: var(--cyan, #3DD6F5); font: 800 9px/13px var(--mono); white-space: nowrap; }
  .addrow { display: flex; gap: 3px; align-items: center; padding: 2px 5px; border-bottom: 1px solid #17171C; }
  .add { flex: 1; height: 18px; border: 1px dashed var(--line2); border-radius: 2px; background: none; color: var(--muted); font: 800 8.5px var(--mono); letter-spacing: 0.08em; }
  .add:hover { color: var(--text); border-color: var(--text); }
  .lane.grp { background: repeating-linear-gradient(135deg, transparent 0 6px, #121216 6px 7px); }
  .lane.frozen { box-shadow: inset 0 0 0 1px rgba(61, 214, 245, 0.35); }
  .hname .bar { width: 4px; align-self: stretch; margin: 4px 0; border-radius: 1px; flex-shrink: 0; }
  .hname b { font-family: var(--sans); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .src, .m { border: 0; border-radius: 2px; padding: 1px 4px; font: 800 8.5px var(--mono); background: #22222A; color: var(--muted); flex-shrink: 0; }
  .src.groove { background: var(--orange); color: var(--ground); }
  .src.back { animation: blink 0.5s steps(2) infinite; }
  .m.on { background: var(--yellow); color: var(--ground); }
  @keyframes blink { 50% { opacity: 0.4; } }
  .local-clip { font-size: 7px; }
  .meter-btn, .meter-form button { border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); color: var(--cyan); font: 800 9px var(--mono); white-space: nowrap; }
  .meter-form { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; padding: 6px 8px; background: var(--panel); font: 700 10px var(--mono); }
  .meter-form label { display: grid; gap: 2px; color: var(--muted); }
  .meter-form input, .meter-form select { width: 76px; height: 21px; padding: 0 4px; background: var(--ground); border: 1px solid var(--line2); color: var(--text); font: inherit; }
  .meter-form button { height: 21px; }
  .meter-form button:disabled { opacity: 0.4; }
  .signature { position: relative; z-index: 3; border: 0; padding: 0 2px; background: var(--ground); color: var(--cyan); font: inherit; pointer-events: auto; }
  .meter-grid { position: absolute; inset: 58px 0 0; width: 100%; height: calc(100% - 58px); pointer-events: none; z-index: 1; }
  .meter-grid .downbeat { stroke: #353543; }
  .meter-grid .pulse { stroke: #282836; }
  .meter-grid .subdivision { stroke: #1B1B26; }
  .mixed .lane, .mixed .alane { background-image: none; }
  .ruler { background: #0F0F12; border-bottom: 1px solid #1C1C22; cursor: text; overflow: hidden; }
  .bn { position: absolute; top: 5px; height: 14px; padding-left: 3px; border-left: 1px solid #2A2A32; font-size: 9px; color: #5A5A66; pointer-events: none; }
  .bn.major { color: var(--text); }
  .brace { position: absolute; top: 0; height: 5px; border: 0; padding: 0; border-radius: 0 0 2px 2px; background: var(--orange); cursor: pointer; }
  .brace.off { background: #5A3A22; }
  .markers { background: #0F0F12; border-bottom: 1px solid var(--line); overflow: hidden; }
  .mk { position: absolute; top: 2px; height: 14px; padding: 0 5px; border: 0; border-radius: 2px; background: #22222A; font: 800 9px var(--mono); white-space: nowrap; display: flex; align-items: center; }
  .mk:hover { background: #2E2E38; }
  .lane { position: relative; border-bottom: 1px solid #17171C; background: #0C0C0F; background-image: linear-gradient(90deg, #2A2A33 1px, transparent 1px), linear-gradient(90deg, #1E1E25 1px, transparent 1px); background-size: var(--major) 100%, var(--grid) 100%; min-width: 0; }
  .beats .lane { background-image: linear-gradient(90deg, #2A2A33 1px, transparent 1px), linear-gradient(90deg, #1E1E25 1px, transparent 1px), linear-gradient(90deg, #141419 1px, transparent 1px); background-size: var(--major) 100%, var(--grid) 100%, var(--beat) 100%; }
  .lane.sel { background-color: #101014; }
  .lane.dim .rg { opacity: 0.4; }
  .rg { position: absolute; top: 3px; bottom: 3px; margin-right: 1px; border: 1px solid var(--c); border-radius: 2px; background: #16161B; padding: 0; overflow: hidden; display: flex; flex-direction: column; text-align: left; cursor: grab; min-width: 4px; }
  .rg::before, .rg::after { content: ''; position: absolute; top: 0; bottom: 0; width: 6px; cursor: ew-resize; }
  .rg::before { left: 0; }
  .rg::after { right: 0; }
  .rg.selected { box-shadow: 0 0 0 1px var(--text); background: #1F1A16; }
  .rg.dragging { opacity: 0.8; cursor: grabbing; }
  .rg.ghost { pointer-events: none; opacity: 0.9; background: color-mix(in srgb, var(--c) 35%, #16161B); border-style: dashed; border-color: var(--text); z-index: 4; overflow: visible; }
  .gtip { position: absolute; left: 4px; top: calc(100% + 4px); background: var(--text); color: var(--ground); font: 700 10px var(--mono); padding: 2px 6px; border-radius: 2px; white-space: nowrap; z-index: 5; }
  .plus { position: absolute; right: -8px; top: -8px; width: 16px; height: 16px; border-radius: 50%; background: var(--text); color: var(--ground); font: 800 13px/16px var(--sans); text-align: center; }
  .rg.missing { border-style: dashed; opacity: 0.5; }
  .rn { height: 13px; flex-shrink: 0; padding: 0 4px; font-size: 9px; font-weight: 800; line-height: 13px; background: var(--c); color: var(--ground); white-space: nowrap; overflow: hidden; }
  .notes { flex: 1; width: 100%; min-height: 0; margin: 3px 0; }
  /* A long arrangement can draw thousands of these. Element opacity makes Chromium process each one
     during layerization as the playhead moves, delaying audio replies. Only the fill needs alpha. */
  .notes rect { fill: var(--c); fill-opacity: 0.8; }
  .notes rect.lp { fill: var(--text); fill-opacity: 0.25; }
  .take { position: absolute; top: 3px; bottom: 3px; border: 1px dashed var(--pink); border-radius: 2px; background: rgba(255, 61, 168, 0.18); color: var(--pink); font: 800 9px var(--mono); padding: 1px 4px; white-space: nowrap; overflow: hidden; pointer-events: none; }
  .loopzone { z-index: 6; position: absolute; top: 22px; bottom: 0; background: rgba(255, 107, 26, 0.05); border-left: 1px solid rgba(255, 107, 26, 0.35); border-right: 1px solid rgba(255, 107, 26, 0.35); pointer-events: none; }
  .cue { z-index: 6; position: absolute; top: 0; bottom: 0; width: 0; border-left: 1px dashed #6A6A76; pointer-events: none; }
  .playhead { z-index: 6; position: absolute; left: 0; top: 0; bottom: 0; width: 1px; background: var(--text); opacity: 0.85; pointer-events: none; will-change: transform; }
  .lane.filedrop { outline: 2px dashed var(--orange); outline-offset: -2px; }
  .arm { margin-left: 4px; color: var(--pink); font-size: 10px; }
</style>
