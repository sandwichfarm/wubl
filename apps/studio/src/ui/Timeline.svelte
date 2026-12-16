<script lang="ts">
  import { autoValue, PPQ, regionEnd, songEnd, TICKS_PER_BAR, TICKS_PER_STEP, MAX_TRACKS, type AutoPoint, type Region, type TempoPoint } from '@wubl/engine';
  import { autoLane } from '../arrange.ts';
  import { snapTick, type Store } from '../state.svelte.ts';
  import { dragGesture, openMenu, SEP } from './gesture.ts';
  import { automationMenu, trackMenu, trackTarget } from './menus.ts';
  import ParamPicker from './ParamPicker.svelte';
  import { fmtAutoValue, paramLabel } from './param-label.ts';
  import type { AutoSel } from '../state.svelte.ts';
  import { carriesFiles, dropFiles, importFiles } from './audio-ui.ts';

  let { store }: { store: Store } = $props();

  const BAR = TICKS_PER_BAR;
  const arr = $derived(store.arrangement);
  const loop = $derived(arr.loop);
  /** Bars on screen: at least 32, always a few past the last thing placed, in steps of 8. */
  const bars = $derived.by(() => {
    const far = Math.max(songEnd(arr), loop.endTick, store.cue, store.songTick ?? 0, ...store.openTakes.map((k) => k.startTick + k.lengthTicks));
    return Math.max(32, Math.ceil((far / BAR + 4) / 8) * 8);
  });
  const total = $derived(bars * BAR);
  const pct = (tick: number) => `${(tick / total) * 100}%`;
  const rulerStep = $derived(bars > 64 ? 4 : 2);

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
    openMenu(store, e, `region · ${store.project.tracks[track]!.name} · bar ${Math.floor(r.startTick / BAR) + 1}`, [
      { label: 'Duplicate', hint: '⌘D · ⌥-drag', run: () => store.duplicateRegion() },
      { label: 'Copy', hint: '⌘C', run: () => store.copyRegion() },
      { label: 'Cut', hint: '⌘X', run: () => store.cutRegion() },
      SEP,
      { label: 'Split at playhead', run: at > r.startTick && at < regionEnd(r) ? () => store.splitRegion(track, r.id) : undefined },
      { label: 'Loop it', hint: 'L', run: () => store.loopSelection() },
      { label: 'Edit clip', hint: 'dbl-click', run: clip ? () => store.openEditor() : undefined },
      { label: 'Make unique', run: clip ? () => store.makeRegionUnique(track, r.id) : undefined },
      SEP,
      ...automationMenu(store, track),
      SEP,
      { label: 'Delete', hint: 'BKSP', danger: true, run: () => store.deleteRegion(track, r.id) },
    ]);
  }

  function laneMenu(e: MouseEvent, track: number) {
    const t = store.project.tracks[track]!;
    const at = Math.floor(tickAt(e.clientX) / BAR) * BAR;
    const slot = t.slots[store.scene] ? store.scene : t.slots.findIndex((c) => c !== null);
    const clip = slot >= 0 ? t.slots[slot] : null;
    const cb = store.regionClipboard;
    store.track = track;
    openMenu(store, e, `lane · ${t.name} · bar ${at / BAR + 1}`, [
      { label: clip ? `Place ${clip.name} here` : 'Place a clip here', hint: 'ENTER', run: clip ? () => store.placeClip(track, slot, at) : undefined },
      { label: `Place scene ${store.project.scenes[store.scene]?.name ?? ''} here`, hint: '⇧ENTER', run: () => { if (!store.placeScene(store.scene, at)) store.flash('that scene is empty'); } },
      { label: 'Paste here', hint: '⌘V', run: cb ? () => { store.setCue(at); store.pasteRegion(); } : undefined },
      SEP,
      { label: 'Set loop: 4 bars from here', run: () => store.setLoop(() => ({ startTick: at, endTick: at + 4 * BAR, on: true })) },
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
    const at = Math.max(0, Math.floor(tickAt(e.clientX) / BAR) * BAR);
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
      const at = Math.floor(tickAt(e.clientX) / BAR) * BAR;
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
      const lo = Math.floor(Math.min(a, b) / BAR) * BAR;
      loopDrag = { a: lo, b: Math.max(lo + BAR, Math.ceil(Math.max(a, b) / BAR) * BAR) };
    };
    el.onpointerup = () => {
      el.onpointermove = null;
      el.onpointerup = null;
      const l = loopDrag;
      loopDrag = null;
      if (dragged && l) store.setLoop(() => ({ startTick: l.a, endTick: l.b, on: true }));
      else store.seek(Math.floor(a / BAR) * BAR);
    };
  }

  /** The note marks inside a region: clip notes repeated over its length, in region-relative ticks. */
  function marks(track: number, r: { slot: number; lengthTicks: number; offsetTicks: number }) {
    const clip = store.project.tracks[track]?.slots[r.slot];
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
      const step = fine ? PPQ : BAR;
      const sel = store.selectedRegion;
      if ((k === 'ArrowLeft' || k === 'ArrowRight') && e.altKey && sel && store.region) {
        const d = k === 'ArrowRight' ? step : -step;
        store.updateRegion(store.region.track, sel.id, (r) => ({ ...r, startTick: Math.max(0, r.startTick + d) }), `nudge:${sel.id}`);
        return true;
      }
      if (k === 'ArrowLeft' || k === 'ArrowRight') { store.seek(Math.max(0, snapTick(store.cue, fine) + (k === 'ArrowRight' ? step : -step))); return true; }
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
        if (store.placeScene(store.scene, store.cue)) store.setCue(store.cue + store.sceneBars(store.scene) * BAR);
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
  const barOf = (t: number) => Math.floor(t / BAR) + 1;
  const rampLabel = (p: TempoPoint) => (p.ramp ? ` · RAMP ${Math.round((p.ramp / BAR) * 100) / 100} BAR${p.ramp === BAR ? '' : 'S'}` : '');

  function tempoRowClick(e: MouseEvent) {
    if (e.button !== 0 || e.altKey) return;
    const at = Math.floor(tickAt(e.clientX) / BAR) * BAR;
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
      { label: 'Ramp', row: [1, 2, 4, 8].map((n) => ({ label: `${n}`, title: `ramp over ${n} bar${n === 1 ? '' : 's'}`, on: p.ramp === n * BAR, run: () => store.setTempoRamp(p.tick, n * BAR) })) },
      { label: 'Type BPM', hint: 'dbl-click', run: () => (tempoEdit = p.tick) },
      SEP,
      { label: 'Remove', hint: '⌥-click', danger: true, run: () => store.removeTempo(p.tick) },
    ]);
  }

  function tempoRowMenu(e: MouseEvent) {
    const at = Math.floor(tickAt(e.clientX) / BAR) * BAR;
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
  const trackRows = $derived(store.project.tracks.map((t) => `minmax(26px, 1fr)${(store.autoShown[t.id] ?? []).map(() => ` ${AUTO_ROW}px`).join('')}`).join(' '));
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
  const loopShown = $derived(loopDrag ? { startTick: loopDrag.a, endTick: loopDrag.b, on: true } : loop);
</script>

<div class="tl">
  <div class="heads" style:grid-template-rows={`22px 18px 18px ${trackRows}${addRow}`}>
    <div class="corner">
      <button class="back" class:hot={store.overridden > 0 || store.grooveOnly} disabled={store.overridden === 0 && !store.grooveOnly} title={store.grooveOnly ? 'Only GROOVE is playing: bring the song in from POS, every track on its timeline' : 'Every track a GROOVE launch took over plays the timeline again'} onclick={() => store.backToTimeline()}>↩ BACK TO TIMELINE</button>
    </div>
    <div class="tlabel" title="Tempo changes: click the row to add one">TEMPO</div>
    <div class="corner row">
      <button class="autoall" class:on={allShown} class:some={!allShown && Object.keys(store.autoShown).length > 0} aria-pressed={allShown} data-auto-all
        title={allShown ? 'Hide every automation lane (⇧A)' : 'Show a lane on every track (⇧A)'}
        onclick={() => store.showAllAutomation()}>{allShown ? '▾' : '▸'} AUTOMATION</button>
      <button class="autox every" class:on={everyShown} aria-pressed={everyShown} data-auto-every disabled={!(arr.automation ?? []).some((l) => l.points.length > 0)}
        title="Show every automated param as its own lane, side by side (⌥⇧A)" aria-label="Show every automated lane" onclick={() => store.showAutomated(null, true)}>≡</button>
      <button class="autox" data-auto-none disabled={!store.anyAutoShown} title="Hide every automation lane" aria-label="Hide every automation lane" onclick={() => store.showAllAutomation(false)}>✕</button>
      <button class="loopbtn" class:on={loop.on} aria-pressed={loop.on} title="Loop the brace (L loops the selected region)" onclick={() => store.toggleLoop()}>⟲ LOOP {Math.floor(loop.startTick / BAR) + 1}–{Math.floor(loop.endTick / BAR) + 1}</button>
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
        <button class="src" class:groove class:back={tv?.back} title={groove ? 'Plays from GROOVE: click to hand it back to the timeline' : 'Plays from the timeline'} aria-label={`${t.name} plays from ${groove ? 'GROOVE' : 'timeline'}`}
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

  <div class="area" bind:this={area} style:--bars={bars} data-total={total} style:grid-template-rows={`22px 18px 18px ${trackRows}${addRow}`}>
    <div class="ruler" role="slider" tabindex="-1" aria-label="Song position: click to move, drag to set the loop" aria-valuemin={0} aria-valuemax={total} aria-valuenow={store.cue} onpointerdown={rulerPointer}>
      {#each Array.from({ length: bars / rulerStep }, (_, i) => i * rulerStep) as b (b)}
        <span class="bn" class:major={b % 4 === 0} style:left={pct(b * BAR)}>{b + 1}</span>
      {/each}
      <button class="brace" class:off={!loopShown.on} style:left={pct(loopShown.startTick)} style:width={pct(loopShown.endTick - loopShown.startTick)}
        aria-label={`Loop ${loop.on ? 'on' : 'off'}`} title="Click: loop on/off · drag the ruler to set it" onpointerdown={(e) => e.stopPropagation()} onclick={() => store.toggleLoop()}></button>
    </div>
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
          {@const clip = t.slots[r.slot]}
          {@const mk = marks(i, shown)}
          <button class="rg" class:selected={store.region?.id === r.id} class:missing={!clip} class:dragging={!!d}
            style:left={pct(shown.startTick)} style:width={pct(shown.lengthTicks)}
            aria-label={`${t.name} region ${clip?.name ?? 'empty slot'} at bar ${Math.floor(shown.startTick / BAR) + 1}`}
            data-menu onpointerdown={(e) => regionPointer(e, i, r)} onclick={(e) => e.stopPropagation()} oncontextmenu={(e) => regionMenu(e, i, r)}
            ondblclick={(e) => { e.stopPropagation(); store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true } })); store.focus = 'bottom'; }}>
            <span class="rn">{clip?.name ?? `slot ${r.slot + 1} empty`}</span>
            <svg class="notes" viewBox={`0 0 ${shown.lengthTicks} 1`} preserveAspectRatio="none" aria-hidden="true">
              {#each mk.loops as x (x)}<rect class="lp" x={x} y="0" width={shown.lengthTicks / 400} height="1" />{/each}
              {#each mk.notes as n, j (j)}<rect x={n.x} y={n.y * 0.86} width={n.w} height="0.14" />{/each}
            </svg>
          </button>
        {/each}
        {#if drag && drag.move && (drag.copy || drag.lane !== drag.track) && drag.lane === i}
          {@const src = store.project.tracks[drag.track]?.slots[arr.lanes[drag.track]?.find((x) => x.id === drag?.id)?.slot ?? -1]}
          <span class="rg ghost" style:left={pct(drag.start)} style:width={pct(drag.length)} style:--c={store.project.tracks[drag.track]?.color} data-region-ghost>
            <span class="rn">{src?.name ?? ''}</span>
            <span class="gtip">{drag.copy ? '⌥ COPY' : 'MOVE'} → bar {Math.floor(drag.start / BAR) + 1}{drag.lane !== drag.track ? ` · ${t.name}` : ''}</span>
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
              data-auto-point={p.tick} aria-label={`${L.spec?.name ?? L.param} ${fmtVal(p.value, L)} at bar ${Math.round((p.tick / BAR + 1) * 100) / 100}`} title={`${fmtVal(p.value, L)} · ⌥click: remove`}
              data-menu onpointerdown={(e) => autoPointPointer(e, i, sel, p)} oncontextmenu={(e) => autoLaneMenu(e, i, sel, p)}></button>
          {/each}
        </div>
      {/each}
    {/each}
    {#if addRow}<div class="lane addpad" aria-hidden="true"></div>{/if}
    {#if loopShown.on}<span class="loopzone" style:left={pct(loopShown.startTick)} style:width={pct(loopShown.endTick - loopShown.startTick)}></span>{/if}
    <span class="cue" style:left={pct(store.cue)}></span>
    {#if playhead !== null}<span class="playhead" style:left={pct(playhead)}></span>{/if}
  </div>
</div>
{#if picker}
  <ParamPicker {store} track={picker.track} lane={picker.lane} anchor={picker.anchor} onclose={() => { picker = null; autoSel = null; }} />
{/if}

<style>
  /* Scrolls up and down when automation lanes make it taller than the pane; ruler, tempo and markers stay pinned. */
  .tl { flex: 1; min-height: 0; display: flex; align-items: flex-start; overflow: hidden auto; overscroll-behavior: contain; font-family: var(--mono); font-size: 11px; user-select: none; }
  .heads { width: 190px; flex-shrink: 0; display: grid; grid-template-columns: minmax(0, 1fr); min-height: 100%; border-right: 1px solid var(--line); }
  .area { position: relative; flex: 1; min-width: 0; display: grid; min-height: 100%; overflow: clip; }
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
  .alane { position: relative; border-bottom: 1px solid #17171C; background: #0A0A0C; background-image: linear-gradient(90deg, #17171C 1px, transparent 1px); background-size: calc(100% / var(--bars)) 100%; cursor: crosshair; }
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
  .ruler { background: #0F0F12; border-bottom: 1px solid #1C1C22; cursor: text; }
  .bn { position: absolute; top: 5px; height: 14px; padding-left: 3px; border-left: 1px solid #2A2A32; font-size: 9px; color: #5A5A66; pointer-events: none; }
  .bn.major { color: var(--text); }
  .brace { position: absolute; top: 0; height: 5px; border: 0; padding: 0; border-radius: 0 0 2px 2px; background: var(--orange); cursor: pointer; }
  .brace.off { background: #5A3A22; }
  .markers { background: #0F0F12; border-bottom: 1px solid var(--line); overflow: hidden; }
  .mk { position: absolute; top: 2px; height: 14px; padding: 0 5px; border: 0; border-radius: 2px; background: #22222A; font: 800 9px var(--mono); white-space: nowrap; display: flex; align-items: center; }
  .mk:hover { background: #2E2E38; }
  .lane { position: relative; border-bottom: 1px solid #17171C; background: #0C0C0F; background-image: linear-gradient(90deg, #1E1E25 1px, transparent 1px); background-size: calc(100% / var(--bars)) 100%; min-width: 0; }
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
  .notes rect { fill: var(--c); opacity: 0.8; }
  .notes rect.lp { fill: var(--text); opacity: 0.25; }
  .take { position: absolute; top: 3px; bottom: 3px; border: 1px dashed var(--pink); border-radius: 2px; background: rgba(255, 61, 168, 0.18); color: var(--pink); font: 800 9px var(--mono); padding: 1px 4px; white-space: nowrap; overflow: hidden; pointer-events: none; }
  .loopzone { z-index: 6; position: absolute; top: 22px; bottom: 0; background: rgba(255, 107, 26, 0.05); border-left: 1px solid rgba(255, 107, 26, 0.35); border-right: 1px solid rgba(255, 107, 26, 0.35); pointer-events: none; }
  .cue { z-index: 6; position: absolute; top: 0; bottom: 0; width: 0; border-left: 1px dashed #6A6A76; pointer-events: none; }
  .playhead { z-index: 6; position: absolute; top: 0; bottom: 0; width: 1px; background: var(--text); opacity: 0.85; pointer-events: none; }
  .lane.filedrop { outline: 2px dashed var(--orange); outline-offset: -2px; }
  .arm { margin-left: 4px; color: var(--pink); font-size: 10px; }
</style>
