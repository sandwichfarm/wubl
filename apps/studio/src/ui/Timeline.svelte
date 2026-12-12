<script lang="ts">
  import { PPQ, regionEnd, songEnd, TICKS_PER_BAR, TRACKS, type Region } from '@wubl/engine';
  import { snapTick, type Store } from '../state.svelte.ts';
  import { dragGesture, openMenu, SEP } from './gesture.ts';
  import { trackMenu, trackTarget } from './menus.ts';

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
    ]);
  }

  function headDrag(e: PointerEvent, i: number) {
    const t = store.project.tracks[i]!;
    dragGesture(store, e, { ghost: { label: t.name, color: t.color }, resolve: (el) => trackTarget(store, el, i) });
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
        const t = (store.track + (k === 'ArrowDown' ? 1 : -1) + TRACKS) % TRACKS;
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

  const playhead = $derived(store.songTick);
  const loopShown = $derived(loopDrag ? { startTick: loopDrag.a, endTick: loopDrag.b, on: true } : loop);
</script>

<div class="tl">
  <div class="heads">
    <div class="corner">
      <button class="back" class:hot={store.overridden > 0} disabled={store.overridden === 0} title="Every track a GROOVE launch took over plays the timeline again" onclick={() => store.backToTimeline()}>↩ BACK TO TIMELINE</button>
      <button class="loopbtn" class:on={loop.on} aria-pressed={loop.on} title="Loop the brace (L loops the selected region)" onclick={() => store.toggleLoop()}>⟲ LOOP {Math.floor(loop.startTick / BAR) + 1}–{Math.floor(loop.endTick / BAR) + 1}</button>
    </div>
    {#each store.project.tracks as t, i (t.id)}
      {@const tv = store.tracks[i]}
      {@const groove = tv?.source === 'session'}
      <div class="head" class:sel={store.track === i} data-drop-track={i}>
        <button class="hname" data-menu onpointerdown={(e) => headDrag(e, i)} oncontextmenu={(e) => { store.track = i; openMenu(store, e, `track · ${t.name}`, trackMenu(store, i)); }} onclick={() => { store.track = i; store.region = null; store.deviceSlot = 0; store.page = 0; }}>
          <span class="bar" style:background={t.color}></span><b>{t.name}</b>
        </button>
        <button class="src" class:groove class:back={tv?.back} title={groove ? 'Plays from GROOVE: click to hand it back to the timeline' : 'Plays from the timeline'} aria-label={`${t.name} plays from ${groove ? 'GROOVE' : 'timeline'}`}
          onclick={() => { if (groove) store.backToTimeline(i); }}>{groove ? 'GROOVE' : 'TL'}</button>
        <button class="m" class:on={t.mute} aria-pressed={t.mute} aria-label={`Mute ${t.name}`} onclick={() => store.editTrack(i, (x) => ({ ...x, mute: !x.mute }))}>M</button>
      </div>
    {/each}
  </div>

  <div class="area" bind:this={area} style:--bars={bars} data-total={total}>
    <div class="ruler" role="slider" tabindex="-1" aria-label="Song position: click to move, drag to set the loop" aria-valuemin={0} aria-valuemax={total} aria-valuenow={store.cue} onpointerdown={rulerPointer}>
      {#each Array.from({ length: bars / rulerStep }, (_, i) => i * rulerStep) as b (b)}
        <span class="bn" class:major={b % 4 === 0} style:left={pct(b * BAR)}>{b + 1}</span>
      {/each}
      <button class="brace" class:off={!loopShown.on} style:left={pct(loopShown.startTick)} style:width={pct(loopShown.endTick - loopShown.startTick)}
        aria-label={`Loop ${loop.on ? 'on' : 'off'}`} title="Click: loop on/off · drag the ruler to set it" onpointerdown={(e) => e.stopPropagation()} onclick={() => store.toggleLoop()}></button>
    </div>
    <div class="markers">
      {#each arr.markers as m (m.tick)}
        <button class="mk" style:left={pct(m.tick)} title="Click: go here · ⌥click: remove" onclick={(e) => (e.altKey ? store.removeMarker(m.tick) : store.seek(m.tick))}>▸ {m.name}</button>
      {/each}
    </div>
    {#each store.project.tracks as t, i (t.id)}
      {@const tv = store.tracks[i]}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="lane" class:dim={tv?.source === 'session'} class:sel={store.track === i} style:--c={t.color} data-lane={i} onclick={(e) => laneClick(e, i)} oncontextmenu={(e) => laneMenu(e, i)}>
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
    {/each}
    {#if loopShown.on}<span class="loopzone" style:left={pct(loopShown.startTick)} style:width={pct(loopShown.endTick - loopShown.startTick)}></span>{/if}
    <span class="cue" style:left={pct(store.cue)}></span>
    {#if playhead !== null}<span class="playhead" style:left={pct(playhead)}></span>{/if}
  </div>
</div>

<style>
  .tl { flex: 1; min-height: 0; display: flex; font-family: var(--mono); font-size: 11px; user-select: none; }
  .heads { width: 132px; flex-shrink: 0; display: grid; grid-template-rows: 40px repeat(8, minmax(26px, 1fr)); border-right: 1px solid var(--line); }
  .area { position: relative; flex: 1; min-width: 0; display: grid; grid-template-rows: 22px 18px repeat(8, minmax(26px, 1fr)); overflow: hidden; }
  .corner { display: flex; flex-direction: column; justify-content: center; gap: 2px; padding: 0 6px; border-bottom: 1px solid var(--line); }
  .corner button { height: 16px; border: 0; border-radius: 2px; font: 800 8.5px var(--mono); letter-spacing: 0.02em; white-space: nowrap; overflow: hidden; }
  .back { background: #1C1C22; color: var(--muted); }
  .back.hot { background: var(--orange); color: var(--ground); }
  .loopbtn { background: #1C1C22; color: var(--muted); }
  .loopbtn.on { color: var(--orange); box-shadow: inset 0 0 0 1px var(--orange); }
  .head { display: flex; align-items: center; gap: 3px; padding: 0 5px 0 0; border-bottom: 1px solid #17171C; background: #0F0F12; min-width: 0; }
  .head.sel { background: #16161B; }
  .hname { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; align-self: stretch; border: 0; background: none; padding: 0 0 0 6px; text-align: left; }
  .hname .bar { width: 4px; align-self: stretch; margin: 4px 0; border-radius: 1px; flex-shrink: 0; }
  .hname b { font-family: var(--sans); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .src, .m { border: 0; border-radius: 2px; padding: 1px 4px; font: 800 8.5px var(--mono); background: #22222A; color: var(--muted); flex-shrink: 0; }
  .src.groove { background: var(--orange); color: var(--ground); }
  .src.back { animation: blink 0.5s steps(2) infinite; }
  .m.on { background: var(--yellow); color: var(--ground); }
  @keyframes blink { 50% { opacity: 0.4; } }
  .ruler { position: relative; background: #0F0F12; border-bottom: 1px solid #1C1C22; cursor: text; }
  .bn { position: absolute; top: 5px; height: 14px; padding-left: 3px; border-left: 1px solid #2A2A32; font-size: 9px; color: #5A5A66; pointer-events: none; }
  .bn.major { color: var(--text); }
  .brace { position: absolute; top: 0; height: 5px; border: 0; padding: 0; border-radius: 0 0 2px 2px; background: var(--orange); cursor: pointer; }
  .brace.off { background: #5A3A22; }
  .markers { position: relative; background: #0F0F12; border-bottom: 1px solid var(--line); overflow: hidden; }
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
  .loopzone { position: absolute; top: 22px; bottom: 0; background: rgba(255, 107, 26, 0.05); border-left: 1px solid rgba(255, 107, 26, 0.35); border-right: 1px solid rgba(255, 107, 26, 0.35); pointer-events: none; }
  .cue { position: absolute; top: 0; bottom: 0; width: 0; border-left: 1px dashed #6A6A76; pointer-events: none; }
  .playhead { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--text); opacity: 0.85; pointer-events: none; }
</style>
