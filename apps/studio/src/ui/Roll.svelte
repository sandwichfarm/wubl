<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { meterBar, meterBeat, meterGroups, TICKS_PER_BAR, TICKS_PER_STEP, type Note } from '@wubl/engine';
  import type { PaneId, Store } from '../state.svelte.ts';
  import EditorSide from './EditorSide.svelte';
  import { openMenu, primary, SEP } from './gesture.ts';
  import { rollNoteCells } from './roll-grid.ts';
  import { retainedPointer } from './retained-pointer.ts';
  import { retainedReads } from './retained-reads.ts';

  let { store, pane }: { store: Store; pane: PaneId } = $props();
  const active = $derived(store.bottomView === 'roll');
  // Drawing can unsubscribe while hidden. Gestures always edit the real store.
  const view = $derived(retainedReads(store, () => active));
  const pointer = retainedPointer();
  const t = $derived(view.selectedTrack);
  const clip = $derived(view.selectedClip);
  // A project edit can invalidate several thousand cells through the selected
  // clip. Publish only the fields that actually changed before painting. Event
  // handlers still read the current clip, including edits in the same turn.
  let meter = $state.raw(untrack(() => clip?.meter));
  let lengthTicks = $state(untrack(() => clip?.lengthTicks));
  let notes = $state.raw(untrack(() => clip?.notes));
  $effect.pre(() => {
    meter = clip?.meter;
    lengthTicks = clip?.lengthTicks;
    notes = clip?.notes;
  });
  const stepTicks = $derived(meter ? Math.min(TICKS_PER_STEP, meterBeat(meter)) : TICKS_PER_STEP);
  const barTicks = $derived(meter ? meterBar(meter) : TICKS_PER_BAR);
  const pulseSteps = $derived.by(() => {
    if (!meter) return [0, 4, 8, 12];
    let at = 0;
    const beat = meterBeat(meter);
    return meterGroups(meter).map(size => {
      const first = at;
      at += size * beat / stepTicks;
      return first;
    });
  });
  const steps = $derived(lengthTicks === undefined ? 16 : Math.ceil(lengthTicks / stepTicks));
  const stepsPerBar = $derived(barTicks / stepTicks);
  const perPage = $derived(Math.max(1, Math.floor(128 / stepsPerBar)) * stepsPerBar);
  const pageCount = $derived(steps <= 256 ? 1 : Math.ceil(steps / perPage));
  let page = $state(0);
  const pageStart = $derived(pageCount > 1 ? page * perPage : 0);
  const pageEnd = $derived(pageCount > 1 ? Math.min(steps, pageStart + perPage) : steps);
  const pageSteps = $derived(Array.from({ length: pageEnd - pageStart }, (_, i) => pageStart + i));
  const pageNotes = $derived(notes?.filter(n => n.tick >= pageStart * stepTicks && n.tick < pageEnd * stepTicks) ?? []);
  const pageLabel = (index: number) => `Bars ${Math.floor(index * perPage / stepsPerBar) + 1}–${Math.ceil(Math.min(steps, (index + 1) * perPage) / stepsPerBar)}`;
  const tv = $derived(view.tracks[view.track]);
  const playStep = $derived(active && tv && tv.slot === view.scene && view.playing ? Math.floor(tv.progress * steps) : -1);
  // Reading playStep in every cell schedules the whole roll on each progress update. Only the two
  // columns that gain or lose the highlight need to react when the step actually changes.
  const highlighted = $state<boolean[]>([]);
  $effect(() => {
    const step = playStep;
    if (step < 0) return;
    highlighted[step] = true;
    return () => { highlighted[step] = false; };
  });

  const ROWS = 30;
  function firstPitch() {
    let highest = -1;
    for (const n of clip?.notes ?? []) highest = Math.max(highest, n.pitch);
    const high = highest < 0 ? 72 : highest + 3;
    return Math.max(0, Math.min(127 - ROWS + 1, high - ROWS + 1));
  }
  let low = $state(untrack(firstPitch));
  const noteCells = $derived(rollNoteCells(notes ?? [], { firstStep: pageStart, endStep: pageEnd, stepTicks, low, rows: ROWS }));
  let cur = $state({ row: 60, step: 0 });
  const cursorPitch = $derived(view.focus === pane ? cur.row : null);
  let len = $state(2);
  let selected = $state.raw<Note[]>([]);
  const selectedNotes = $derived(new Set(selected));
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const pname = (p: number) => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`;
  const isBlack = (p: number) => [1, 3, 6, 8, 10].includes(p % 12);
  const pitches = $derived(Array.from({ length: ROWS }, (_, i) => low + ROWS - 1 - i));

  // When a different clip opens, bring its notes to the top of the view.
  let rollEl: HTMLDivElement | undefined = $state();
  // Keep the 30 pitch lanes for scrolling, but only build step buttons near the viewport.
  // Reopening a 15-bar clip otherwise creates 7,200 buttons before audio replies can run.
  const ROW_H = 12;
  let height = $state(0), scrollTop = $state(0);
  const firstRow = $derived(Math.max(0, Math.floor(scrollTop / ROW_H) - 1));
  const lastRow = $derived(Math.min(ROWS - 1, Math.ceil((scrollTop + height) / ROW_H)));
  // Even the visible part of a long roll can take over 40 ms to open. During playback
  // give the renderer a chance to deliver audio replies between batches of step buttons.
  let drawnRows = $state(0);
  const rowBatch = () => store.playing ? Math.max(1, Math.floor(768 / Math.max(1, pageSteps.length))) : ROWS;
  onMount(() => { drawnRows = Math.min(ROWS, rowBatch()); });
  $effect(() => {
    if (!active || drawnRows >= lastRow - firstRow + 1) return;
    const timer = setTimeout(() => { drawnRows = Math.min(ROWS, drawnRows + rowBatch()); }, 12);
    return () => clearTimeout(timer);
  });
  // Keyed on the id alone: an edit replaces the clip object, and that must not reset the view or the selection.
  const clipId = $derived(clip?.id);
  $effect(() => {
    void clipId;
    untrack(() => {
      low = firstPitch();
      scrollTop = 0;
      if (rollEl) rollEl.scrollTop = 0;
      selected = [];
      page = 0;
      cur = { ...cur, step: 0 };
    });
  });

  $effect(() => {
    if (cur.step >= steps) cur = { ...cur, step: steps - 1 };
    const next = pageCount > 1 ? Math.min(pageCount - 1, Math.floor(cur.step / perPage)) : 0;
    if (next !== page) page = next;
  });

  function selectPage(index: number) {
    cur = { ...cur, step: Math.min(steps - 1, index * perPage) };
  }

  // Keep the selection pointing at live notes after edits replace them.
  $effect(() => { const ns = clip?.notes ?? []; if (selected.some((n) => !ns.includes(n))) selected = selected.filter((n) => ns.includes(n)); });

  function noteAt(pitch: number, step: number): Note | undefined {
    const tk = step * stepTicks;
    return clip?.notes.find((n) => n.pitch === pitch && n.tick <= tk && tk < n.tick + n.dur);
  }
  function add(pitch: number, step: number, vel = store.velocity): Note {
    const note: Note = { tick: step * stepTicks, dur: Math.min(len * stepTicks, (clip?.lengthTicks ?? steps * stepTicks) - step * stepTicks), pitch, vel };
    store.setNotes((ns) => [...ns, note]);
    return note;
  }
  function audition(p: number) { store.noteOn(p); setTimeout(() => store.noteOff(p), 150); }

  let stopMoving: (() => void) | undefined;
  let dragNote: { note: Note; startX: number; cellW: number } | null = null;
  function down(pitch: number, step: number, e: PointerEvent) {
    if (!primary(e)) return;
    cur = { row: pitch, step };
    store.focus = pane;
    const hit = noteAt(pitch, step);
    if (hit) {
      if (e.detail >= 2) { store.setNotes((ns) => ns.filter((n) => n !== hit)); selected = []; return; }
      if (e.shiftKey) { selected = selected.includes(hit) ? selected.filter((n) => n !== hit) : [...selected, hit]; return; }
      if (!selected.includes(hit)) selected = [hit];
      noteMove(e, hit);
      return;
    }
    const note = add(pitch, step);
    selected = [];
    audition(pitch);
    const cell = e.currentTarget as HTMLElement;
    dragNote = { note, startX: e.clientX, cellW: cell.getBoundingClientRect().width };
    window.addEventListener('pointermove', dragMove);
    window.addEventListener('pointerup', dragUp, { once: true });
  }
  /**
   * Drag selected notes: move them by whole steps and semitones, or (⌥) leave them and drag copies.
   * ⌥-click without moving deletes the note, as before. One drag is one undo step.
   */
  function noteMove(e: PointerEvent, hit: Note) {
    if (!clip) return;
    const cellEl = e.currentTarget as HTMLElement;
    const cell = cellEl.getBoundingClientRect();
    try { cellEl.setPointerCapture(e.pointerId); } catch { /* the buttons check covers it */ }
    const base = clip.notes;
    const moving = selected.length ? selected : [hit];
    const key = `gesture:roll:${performance.now()}`;
    const L = clip.lengthTicks;
    let moved = false;
    let last: { ds: number; dp: number; copy: boolean } = { ds: 0, dp: 0, copy: false };
    const apply = (ds: number, dp: number, copy: boolean) => {
      if (ds === last.ds && dp === last.dp && copy === last.copy) return;
      last = { ds, dp, copy };
      const shift = (n: Note): Note => ({ ...n, tick: Math.max(0, Math.min(L - n.dur, n.tick + ds * stepTicks)), pitch: Math.max(0, Math.min(127, n.pitch + dp)) });
      const shifted = moving.map(shift);
      const still = ds === 0 && dp === 0;
      store.setNotes(() => (copy ? (still ? [...base] : [...base, ...shifted]) : base.map((n) => { const k = moving.indexOf(n); return k >= 0 ? shifted[k]! : n; })), key);
      selected = copy && still ? moving : shifted;
      dragCopy = copy && (ds !== 0 || dp !== 0) ? { n: shifted.length } : null;
    };
    const mv = (ev: PointerEvent) => {
      if (ev.buttons === 0) { done(true); return; }
      const dx = ev.clientX - e.clientX;
      const dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) { moved = true; document.documentElement.dataset.drag = ev.altKey ? 'copy' : 'move'; }
      document.documentElement.dataset.drag = ev.altKey ? 'copy' : 'move';
      apply(Math.round(dx / cell.width), -Math.round(dy / cell.height), ev.altKey);
    };
    const release = () => {
      stopMoving = undefined;
      window.removeEventListener('pointermove', mv, true);
      window.removeEventListener('pointerup', upH, true);
      window.removeEventListener('keydown', esc, true);
      delete document.documentElement.dataset.drag;
      dragCopy = null;
    };
    const done = (commit: boolean) => {
      release();
      if (!moved) { if (commit && e.altKey) { store.setNotes((ns) => ns.filter((n) => n !== hit)); selected = []; } return; }
      if (!commit) { store.setNotes(() => [...base], key); selected = moving.filter((n) => base.includes(n)); }
      else if (last.ds !== 0 || last.dp !== 0) audition(selected[0]?.pitch ?? hit.pitch);
    };
    const upH = () => done(true);
    const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); done(false); } };
    stopMoving = release;
    window.addEventListener('pointermove', mv, true);
    window.addEventListener('pointerup', upH, true);
    window.addEventListener('keydown', esc, true);
  }
  let dragCopy = $state<{ n: number } | null>(null);

  function cellMenu(e: MouseEvent, pitch: number, step: number) {
    if (!clip) return;
    cur = { row: pitch, step };
    store.focus = pane;
    const hit = noteAt(pitch, step);
    if (hit && !selected.includes(hit)) selected = [hit];
    const tg = targets();
    const span = tg.length ? Math.max(...tg.map((n) => n.tick + n.dur)) - Math.min(...tg.map((n) => n.tick)) : 0;
    const L = clip.lengthTicks;
    const setVel = (v: number) => store.setNotes((ns) => ns.map((n) => (tg.includes(n) ? { ...n, vel: v } : n)));
    if (!hit) {
      openMenu(store, e, `roll · ${pname(pitch)} · step ${step + 1}`, [
        { label: 'Add a note here', run: () => { add(pitch, step); audition(pitch); } },
        { label: 'Select all', hint: '⌘A', run: () => (selected = [...clip!.notes]) },
        SEP,
        { label: 'Quantise clip', run: () => store.quantise() },
        { label: 'Legato', run: () => store.legato() },
      ]);
      return;
    }
    openMenu(store, e, `${tg.length > 1 ? `${tg.length} notes` : `note · ${pname(hit.pitch)}`} · step ${hit.tick / stepTicks + 1}`, [
      { label: 'Duplicate after', hint: '⌥-drag', run: span && Math.min(...tg.map((n) => n.tick)) + span * 2 <= L ? () => { const c = tg.map((n) => ({ ...n, tick: n.tick + span })); store.setNotes((ns) => [...ns, ...c]); selected = c; } : undefined },
      { label: 'Velocity', row: [0.25, 0.5, 0.8, 1].map((v) => ({ label: `${Math.round(v * 100)}`, on: tg.every((n) => n.vel === v), run: () => setVel(v) })) },
      { label: `Quantise to 1/${stepTicks === TICKS_PER_STEP ? 16 : 32}`, run: () => store.setNotes((ns) => ns.map((n) => (tg.includes(n) ? { ...n, tick: Math.min(L - stepTicks, Math.round(n.tick / stepTicks) * stepTicks) } : n))) },
      { label: 'Transpose', row: [-12, -1, 1, 12].map((d) => ({ label: d > 0 ? `+${d}` : `${d}`, run: () => store.transpose(d, tg) })) },
      SEP,
      { label: 'Delete', hint: 'BKSP', danger: true, run: () => { store.setNotes((ns) => ns.filter((n) => !tg.includes(n))); selected = []; } },
    ]);
  }

  function dragMove(e: PointerEvent) {
    const d = dragNote;
    if (!d || !clip) return;
    const extra = Math.round((e.clientX - d.startX) / d.cellW);
    const dur = Math.min(clip.lengthTicks - d.note.tick, Math.max(1, extra + 1) * stepTicks);
    if (dur === d.note.dur) return;
    const updated = { ...d.note, dur };
    store.setNotes((ns) => ns.map((n) => (n === d.note ? updated : n)), 'roll-drag');
    dragNote = { ...d, note: updated };
    len = Math.ceil(dur / stepTicks);
  }
  function dragUp() {
    dragNote = null;
    window.removeEventListener('pointermove', dragMove);
    window.removeEventListener('pointerup', dragUp);
  }

  function velDrag(n: Note, e: PointerEvent) {
    if (!primary(e)) return;
    const bar = e.currentTarget as HTMLElement;
    const el = bar.parentElement!;
    bar.setPointerCapture(e.pointerId);
    let target = n;
    const set = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const v = Math.min(1, Math.max(0.02, 1 - (ev.clientY - r.top) / r.height));
      const upd = { ...target, vel: Math.round(v * 100) / 100 };
      store.setNotes((ns) => ns.map((x) => (x === target ? upd : x)), 'vel-drag');
      target = upd;
    };
    set(e);
    bar.onpointermove = (ev) => { if (ev.buttons) set(ev); };
    bar.onlostpointercapture = () => { bar.onpointermove = null; };
  }

  const targets = () => (selected.length ? selected : [noteAt(cur.row, cur.step)].filter((n): n is Note => !!n));

  $effect(() => {
    if (!active) return;
    const handler = (e: KeyboardEvent, note: number | null) => {
      if (!clip) { if (e.key === 'Enter') { store.createClip(); return true; } return false; }
      if (note !== null) {
        if (!store.rec) return false;
        add(note, cur.step);
        audition(note);
        cur = { row: note, step: (cur.step + len) % steps };
        return true;
      }
      const k = e.key;
      const tg = targets();
      if (k === 'ArrowUp' && e.shiftKey) { store.transpose(e.metaKey ? 12 : 1, tg); return true; }
      if (k === 'ArrowDown' && e.shiftKey) { store.transpose(e.metaKey ? -12 : -1, tg); return true; }
      if ((k === 'ArrowUp' || k === 'ArrowDown') && e.altKey) {
        const d = k === 'ArrowUp' ? 0.05 : -0.05;
        store.setNotes((ns) => ns.map((n) => (tg.includes(n) ? { ...n, vel: Math.min(1, Math.max(0.02, Math.round((n.vel + d) * 100) / 100)) } : n)), 'vel-key');
        return true;
      }
      if (k === 'ArrowLeft' && e.shiftKey) { store.setNotes((ns) => ns.map((x) => (tg.includes(x) && x.dur > stepTicks ? { ...x, dur: x.dur - stepTicks } : x))); return true; }
      if (k === 'ArrowRight' && e.shiftKey) { store.setNotes((ns) => ns.map((x) => (tg.includes(x) ? { ...x, dur: Math.min(clip.lengthTicks - x.tick, x.dur + stepTicks) } : x))); return true; }
      if (k === 'ArrowLeft') { cur = { ...cur, step: (cur.step - 1 + steps) % steps }; return true; }
      if (k === 'ArrowRight') { cur = { ...cur, step: (cur.step + 1) % steps }; return true; }
      if (k === 'ArrowUp') { cur = { ...cur, row: Math.min(127, cur.row + 1) }; if (cur.row >= low + ROWS) low = Math.min(127 - ROWS + 1, low + 12); return true; }
      if (k === 'ArrowDown') { cur = { ...cur, row: Math.max(0, cur.row - 1) }; if (cur.row < low) low = Math.max(0, low - 12); return true; }
      if (k === 'PageUp') { low = Math.min(127 - ROWS + 1, low + 12); return true; }
      if (k === 'PageDown') { low = Math.max(0, low - 12); return true; }
      if (k === 'Enter') { const n = noteAt(cur.row, cur.step); if (n) store.setNotes((ns) => ns.filter((x) => x !== n)); else { add(cur.row, cur.step); audition(cur.row); } return true; }
      if (k === 'Backspace' || k === 'Delete') { store.setNotes((ns) => ns.filter((x) => !tg.includes(x))); selected = []; return true; }
      if (k === 'Escape' && selected.length) { selected = []; return true; }
      return false;
    };
    store.keyHandlers[pane] = handler;
    return () => {
      if (store.keyHandlers[pane] === handler) delete store.keyHandlers[pane];
      stopMoving?.();
      dragUp();
      pointer.cancel();
    };
  });
</script>

<div class="ed rollhost" hidden={!active} inert={!active} onpointerdowncapture={pointer.down} onpointerupcapture={pointer.up}>
  {#if active}<EditorSide {store} {selected} />{/if}
  {#if !clip}
    {#if t.group}<div class="empty"><p>{t.name} is a group: it mixes the tracks inside it and holds no clips.</p></div>{:else}<div class="empty"><p>No clip in {t.name} slot {view.scene + 1}.</p><button onclick={() => store.createClip()}>ENTER · NEW 1-BAR CLIP</button></div>{/if}
  {:else}
    <div class="main" style:--steps={pageEnd - pageStart}>
      {#if pageCount > 1}
        <nav class="pages" aria-label="Clip pages">
          <button disabled={page === 0} title="Previous page" aria-label="Previous clip page" onclick={() => selectPage(page - 1)}>‹</button>
          <select aria-label="Clip page" value={page} onchange={e => selectPage(Number(e.currentTarget.value))}>
            {#each Array.from({ length: pageCount }, (_, i) => i) as i (i)}
              <option value={i}>{pageLabel(i)}</option>
            {/each}
          </select>
          <button disabled={page + 1 >= pageCount} title="Next page" aria-label="Next clip page" onclick={() => selectPage(page + 1)}>›</button>
        </nav>
      {/if}
      <div class="roll" style:--row-h={`${ROW_H}px`} style:--c={t.color} bind:this={rollEl} bind:clientHeight={null, h => { if (active && typeof h === 'number') height = h; }}
        onscroll={(e) => { scrollTop = e.currentTarget.scrollTop; }}>
        <div class="keys">
          {#each pitches as p (p)}
            <button class="pk" class:black={isBlack(p)} class:c={p % 12 === 0} onpointerdown={() => audition(p)} tabindex="-1">{p % 12 === 0 || p === cur.row ? pname(p) : ''}</button>
          {/each}
        </div>
        <div class="lanes">
          {#each pitches as p, i (p)}
            {@const cursorRow = cursorPitch === p}
            <div class="lane" class:black={isBlack(p)}>
              {#if (i >= firstRow && i <= lastRow && i < firstRow + drawnRows) || cursorRow}
                {@const row = noteCells.get(p)}
                {#each pageSteps as s, i (i)}
                  {@const n = row?.[i]}
                  <button class="rc" class:bar={s % stepsPerBar === 0} class:beat={pulseSteps.includes(s % stepsPerBar)} class:on={!!n} class:head={n && n.tick === s * stepTicks}
                    class:sel={!!n && selectedNotes.has(n)} class:now={highlighted[s]} class:cursor={cursorRow && cur.step === s}
                    style:--v={n ? 0.45 + n.vel * 0.55 : null} tabindex="-1"
                    aria-label={`${pname(p)} step ${s + 1}${n ? ' note' : ''}`} data-menu onpointerdown={(e) => down(p, s, e)} oncontextmenu={(e) => cellMenu(e, p, s)}></button>
                {/each}
              {/if}
            </div>
          {/each}
        </div>
      </div>
      {#if dragCopy}<div class="rtip" data-roll-tip>⌥ COPY · {dragCopy.n} note{dragCopy.n > 1 ? 's' : ''}</div>{/if}
      <div class="vel">
        <span class="label">VEL</span>
        <div class="vlane">
          {#each pageNotes as n, i (i)}
            <button class="vb" class:sel={selectedNotes.has(n)} tabindex="-1" aria-label={`velocity ${Math.round(n.vel * 100)}`}
              style:left={`${(n.tick / stepTicks - pageStart) / (pageEnd - pageStart) * 100}%`} style:height={`${n.vel * 100}%`} style:background={t.color}
              onpointerdown={(e) => velDrag(n, e)}></button>
          {/each}
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .rollhost[hidden] { display: none; }
  .rollhost { flex: 1; min-height: 0; display: flex; }
  .empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: var(--soft); font-size: 13px; }
  .empty button { border: 0; border-radius: 3px; padding: 8px 12px; background: var(--orange); color: var(--ground); font: 800 11px var(--mono); }
  .main { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .pages { display: flex; align-items: center; gap: 4px; padding: 2px 6px; border-bottom: 1px solid var(--line); }
  .pages select, .pages button { border: 1px solid var(--line2); border-radius: 2px; padding: 2px 5px; background: var(--card); color: var(--text); font: 800 10px var(--mono); }
  .pages button:disabled { opacity: 0.4; }
  .roll { flex: 1; min-height: 0; display: grid; grid-template-columns: 34px 1fr; overflow-y: auto; }
  .keys { display: flex; flex-direction: column; }
  .pk { height: var(--row-h); flex-shrink: 0; border: 0; border-bottom: 1px solid var(--ground); padding: 0 4px 0 0; display: flex; align-items: center; justify-content: flex-end; font: 800 8.5px var(--mono); background: var(--card); color: var(--muted); }
  .pk.black { background: #0E0E11; }
  .pk.c { color: var(--text); }
  .lanes { display: flex; flex-direction: column; background: var(--panel); }
  .lane { height: var(--row-h); flex-shrink: 0; display: grid; grid-template-columns: repeat(var(--steps), minmax(0, 1fr)); border-bottom: 1px solid #141418; }
  .lane.black { background: #0C0C0F; }
  .rc { border: 0; padding: 0; background: transparent; border-left: 1px solid transparent; min-width: 0; }
  .rc.beat { border-left-color: #1E1E25; }
  .rc.bar { border-left-color: #34343E; }
  .rc.now { background: rgba(255, 107, 26, 0.12); }
  .rc.on { background: var(--c); opacity: var(--v); border-left-color: transparent; }
  .rc.head { box-shadow: inset 2px 0 0 #0A0A0C; }
  .rc.sel { outline: 1px solid var(--text); outline-offset: -1px; opacity: 1; }
  .rc.cursor { outline: 2px solid var(--text); outline-offset: -2px; }
  .vel { height: 42px; flex-shrink: 0; display: grid; grid-template-columns: 34px 1fr; border-top: 1px solid var(--line); }
  .vel .label { padding: 3px; font-size: 8px; }
  .vlane { position: relative; margin: 3px 0; }
  .vb { position: absolute; bottom: 0; width: 5px; border: 0; padding: 0; cursor: ns-resize; touch-action: none; }
  .vb.sel { outline: 1px solid var(--text); }
  .rtip { position: absolute; right: 12px; bottom: 72px; z-index: 5; background: var(--text); color: var(--ground); font: 700 10px var(--mono); padding: 3px 6px; border-radius: 2px; pointer-events: none; }
</style>
