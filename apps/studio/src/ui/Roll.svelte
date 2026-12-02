<script lang="ts">
  import { untrack } from 'svelte';
  import { TICKS_PER_STEP, type Note } from '@wubl/engine';
  import type { PaneId, Store } from '../state.svelte.ts';
  import EditorSide from './EditorSide.svelte';

  let { store, pane }: { store: Store; pane: PaneId } = $props();
  const t = $derived(store.selectedTrack);
  const clip = $derived(store.selectedClip);
  const steps = $derived(clip ? Math.round(clip.lengthTicks / TICKS_PER_STEP) : 16);
  const tv = $derived(store.tracks[store.track]);
  const playStep = $derived(tv && tv.slot === store.scene && store.playing ? Math.floor(tv.progress * steps) : -1);

  const ROWS = 30;
  let low = $state(42);
  let cur = $state({ row: 60, step: 0 });
  let len = $state(2);
  let selected = $state.raw<Note[]>([]);
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const pname = (p: number) => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`;
  const isBlack = (p: number) => [1, 3, 6, 8, 10].includes(p % 12);
  const pitches = $derived(Array.from({ length: ROWS }, (_, i) => low + ROWS - 1 - i));

  // When a different clip opens, bring its notes to the top of the view.
  let rollEl: HTMLDivElement | undefined = $state();
  $effect(() => {
    void clip?.id;
    untrack(() => {
      const ps = clip?.notes.map((n) => n.pitch) ?? [];
      const hi = ps.length ? Math.max(...ps) + 3 : 72;
      low = Math.max(0, Math.min(127 - ROWS + 1, hi - ROWS + 1));
      if (rollEl) rollEl.scrollTop = 0;
      selected = [];
    });
  });

  // Keep the selection pointing at live notes after edits replace them.
  $effect(() => { const ns = clip?.notes ?? []; if (selected.some((n) => !ns.includes(n))) selected = selected.filter((n) => ns.includes(n)); });

  function noteAt(pitch: number, step: number): Note | undefined {
    const tk = step * TICKS_PER_STEP;
    return clip?.notes.find((n) => n.pitch === pitch && n.tick <= tk && tk < n.tick + n.dur);
  }
  function add(pitch: number, step: number, vel = store.velocity): Note {
    const note: Note = { tick: step * TICKS_PER_STEP, dur: Math.min(len, steps - step) * TICKS_PER_STEP, pitch, vel };
    store.setNotes((ns) => [...ns, note]);
    return note;
  }
  function audition(p: number) { store.noteOn(p); setTimeout(() => store.noteOff(p), 150); }

  let dragNote: { note: Note; startX: number; cellW: number } | null = null;
  function down(pitch: number, step: number, e: PointerEvent) {
    cur = { row: pitch, step };
    store.focus = pane;
    const hit = noteAt(pitch, step);
    if (hit) {
      if (e.altKey || e.detail >= 2) { store.setNotes((ns) => ns.filter((n) => n !== hit)); selected = []; return; }
      selected = e.shiftKey ? (selected.includes(hit) ? selected.filter((n) => n !== hit) : [...selected, hit]) : [hit];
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
  function dragMove(e: PointerEvent) {
    const d = dragNote;
    if (!d || !clip) return;
    const extra = Math.round((e.clientX - d.startX) / d.cellW);
    const dur = Math.max(1, Math.min(steps - d.note.tick / TICKS_PER_STEP, extra + 1)) * TICKS_PER_STEP;
    if (dur === d.note.dur) return;
    const updated = { ...d.note, dur };
    store.setNotes((ns) => ns.map((n) => (n === d.note ? updated : n)), 'roll-drag');
    dragNote = { ...d, note: updated };
    len = dur / TICKS_PER_STEP;
  }
  function dragUp() { dragNote = null; window.removeEventListener('pointermove', dragMove); }

  function velDrag(n: Note, e: PointerEvent) {
    const el = (e.currentTarget as HTMLElement).parentElement!;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    let target = n;
    const set = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const v = Math.min(1, Math.max(0.02, 1 - (ev.clientY - r.top) / r.height));
      const upd = { ...target, vel: Math.round(v * 100) / 100 };
      store.setNotes((ns) => ns.map((x) => (x === target ? upd : x)), 'vel-drag');
      target = upd;
    };
    set(e);
    (e.currentTarget as HTMLElement).onpointermove = (ev) => { if (ev.buttons) set(ev); };
  }

  const targets = () => (selected.length ? selected : [noteAt(cur.row, cur.step)].filter((n): n is Note => !!n));

  $effect(() => {
    store.keyHandlers[pane] = (e, note) => {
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
      if (k === 'ArrowLeft' && e.shiftKey) { store.setNotes((ns) => ns.map((x) => (tg.includes(x) && x.dur > TICKS_PER_STEP ? { ...x, dur: x.dur - TICKS_PER_STEP } : x))); return true; }
      if (k === 'ArrowRight' && e.shiftKey) { store.setNotes((ns) => ns.map((x) => (tg.includes(x) ? { ...x, dur: Math.min(clip.lengthTicks - x.tick, x.dur + TICKS_PER_STEP) } : x))); return true; }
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
    return () => { delete store.keyHandlers[pane]; };
  });
</script>

<div class="ed">
  <EditorSide {store} {selected} />
  {#if !clip}
    <div class="empty"><p>No clip in {t.name} slot {store.scene + 1}.</p><button onclick={() => store.createClip()}>ENTER · NEW 1-BAR CLIP</button></div>
  {:else}
    <div class="main" style:--steps={steps}>
      <div class="roll" bind:this={rollEl}>
        <div class="keys">
          {#each pitches as p (p)}
            <button class="pk" class:black={isBlack(p)} class:c={p % 12 === 0} onpointerdown={() => audition(p)} tabindex="-1">{p % 12 === 0 || p === cur.row ? pname(p) : ''}</button>
          {/each}
        </div>
        <div class="lanes">
          {#each pitches as p (p)}
            <div class="lane" class:black={isBlack(p)}>
              {#each Array(steps) as _, s (s)}
                {@const n = noteAt(p, s)}
                <button class="rc" class:bar={s % 16 === 0} class:beat={s % 4 === 0} class:on={!!n} class:head={n && n.tick === s * TICKS_PER_STEP}
                  class:sel={!!n && selected.includes(n)} class:now={s === playStep} class:cursor={store.focus === pane && cur.row === p && cur.step === s}
                  style:--c={t.color} style:--v={n ? 0.45 + n.vel * 0.55 : 1} tabindex="-1"
                  aria-label={`${pname(p)} step ${s + 1}${n ? ' note' : ''}`} onpointerdown={(e) => down(p, s, e)}></button>
              {/each}
            </div>
          {/each}
        </div>
      </div>
      <div class="vel">
        <span class="label">VEL</span>
        <div class="vlane">
          {#each clip.notes as n, i (i)}
            <button class="vb" class:sel={selected.includes(n)} tabindex="-1" aria-label={`velocity ${Math.round(n.vel * 100)}`}
              style:left={`${(n.tick / clip.lengthTicks) * 100}%`} style:height={`${n.vel * 100}%`} style:background={t.color}
              onpointerdown={(e) => velDrag(n, e)}></button>
          {/each}
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .ed { flex: 1; min-height: 0; display: flex; }
  .empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: var(--soft); font-size: 13px; }
  .empty button { border: 0; border-radius: 3px; padding: 8px 12px; background: var(--orange); color: var(--ground); font: 800 11px var(--mono); }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .roll { flex: 1; min-height: 0; display: grid; grid-template-columns: 34px 1fr; overflow-y: auto; }
  .keys { display: flex; flex-direction: column; }
  .pk { height: 12px; flex-shrink: 0; border: 0; border-bottom: 1px solid var(--ground); padding: 0 4px 0 0; display: flex; align-items: center; justify-content: flex-end; font: 800 8.5px var(--mono); background: var(--card); color: var(--muted); }
  .pk.black { background: #0E0E11; }
  .pk.c { color: var(--text); }
  .lanes { display: flex; flex-direction: column; background: var(--panel); }
  .lane { height: 12px; flex-shrink: 0; display: grid; grid-template-columns: repeat(var(--steps), minmax(0, 1fr)); border-bottom: 1px solid #141418; }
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
</style>
