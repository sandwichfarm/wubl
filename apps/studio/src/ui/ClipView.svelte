<script lang="ts">
  import { TICKS_PER_BAR, TICKS_PER_STEP, type Note } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';

  let { store }: { store: Store } = $props();
  const t = $derived(store.selectedTrack);
  const clip = $derived(store.selectedClip);
  const drum = $derived(store.isDrumTrack());
  const voices = $derived(store.hello(t.instrument)?.voices ?? ['KICK', 'SNARE', 'CH', 'OH', 'CLAP', 'RIM', 'TOM', 'PERC']);
  const steps = $derived(clip ? Math.round(clip.lengthTicks / TICKS_PER_STEP) : 16);
  const bars = $derived(clip ? Math.round(clip.lengthTicks / TICKS_PER_BAR) : 1);
  const tv = $derived(store.tracks[store.track]);
  const playStep = $derived(tv && tv.slot === store.scene && store.playing ? Math.floor(tv.progress * steps) : -1);

  let bar = $state(0);
  let cur = $state({ row: 0, step: 0 });
  let low = $state(48); // lowest pitch shown in the roll
  const ROWS = 24;
  let len = $state(2); // default note length in steps
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const pname = (p: number) => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`;
  const isBlack = (p: number) => [1, 3, 6, 8, 10].includes(p % 12);

  $effect(() => { if (bar >= bars) bar = 0; });

  // ---------------- steps
  function stepAt(voice: number, step: number): Note | undefined {
    return clip?.notes.find((n) => n.pitch === 36 + voice && n.tick === step * TICKS_PER_STEP);
  }
  function toggleStep(voice: number, step: number, cycle = false) {
    const existing = stepAt(voice, step);
    if (existing && cycle) {
      const next = existing.vel > 0.9 ? 0.75 : existing.vel > 0.6 ? 0.45 : 1;
      store.setNotes((ns) => ns.map((n) => (n === existing ? { ...n, vel: next } : n)));
      return;
    }
    if (existing) store.setNotes((ns) => ns.filter((n) => n !== existing));
    else store.setNotes((ns) => [...ns, { tick: step * TICKS_PER_STEP, dur: TICKS_PER_STEP, pitch: 36 + voice, vel: store.velocity }]);
  }

  // ---------------- roll
  const pitches = $derived(Array.from({ length: ROWS }, (_, i) => low + ROWS - 1 - i));
  function noteAt(pitch: number, step: number): Note | undefined {
    const tk = step * TICKS_PER_STEP;
    return clip?.notes.find((n) => n.pitch === pitch && n.tick <= tk && tk < n.tick + n.dur);
  }
  let dragNote: { note: Note; startX: number; cellW: number } | null = null;
  function rollDown(pitch: number, step: number, e: PointerEvent) {
    cur = { row: pitch, step };
    const hit = noteAt(pitch, step);
    if (hit) { store.setNotes((ns) => ns.filter((n) => n !== hit)); return; }
    const note: Note = { tick: step * TICKS_PER_STEP, dur: len * TICKS_PER_STEP, pitch, vel: store.velocity };
    store.setNotes((ns) => [...ns, note]);
    store.noteOn(pitch); setTimeout(() => store.noteOff(pitch), 150);
    const cell = e.currentTarget as HTMLElement;
    dragNote = { note, startX: e.clientX, cellW: cell.getBoundingClientRect().width };
    window.addEventListener('pointermove', rollMove);
    window.addEventListener('pointerup', rollUp, { once: true });
  }
  function rollMove(e: PointerEvent) {
    if (!dragNote || !clip) return;
    const d = dragNote;
    const extra = Math.round((e.clientX - d.startX) / d.cellW);
    const dur = Math.max(1, Math.min(steps - d.note.tick / TICKS_PER_STEP, extra + 1)) * TICKS_PER_STEP;
    if (dur === d.note.dur) return;
    const updated = { ...d.note, dur };
    store.setNotes((ns) => ns.map((n) => (n === d.note ? updated : n)));
    dragNote = { ...d, note: updated };
    len = dur / TICKS_PER_STEP;
  }
  function rollUp() { dragNote = null; window.removeEventListener('pointermove', rollMove); }

  function onKey(e: KeyboardEvent) {
    if (store.view !== 'clip') return;
    const target = e.target as HTMLElement;
    if (target?.tagName === 'INPUT') return;
    if (!clip) {
      if (e.key === 'Enter' || (e.key.toLowerCase() === 'n' && e.shiftKey)) { store.createClip(); e.preventDefault(); }
      return;
    }
    const k = e.key;
    if (drum) {
      if (k === 'ArrowLeft') cur = { ...cur, step: (cur.step - 1 + steps) % steps };
      else if (k === 'ArrowRight') cur = { ...cur, step: (cur.step + 1) % steps };
      else if (k === 'ArrowUp' && !e.shiftKey) cur = { ...cur, row: (cur.row - 1 + voices.length) % voices.length };
      else if (k === 'ArrowDown' && !e.shiftKey) cur = { ...cur, row: (cur.row + 1) % voices.length };
      else if (k === 'Enter') toggleStep(cur.row, cur.step, e.shiftKey);
      else if (k === 'Backspace' || k === 'Delete') { const n = stepAt(cur.row, cur.step); if (n) store.setNotes((ns) => ns.filter((x) => x !== n)); }
      else return;
      bar = Math.floor(cur.step / 16);
    } else {
      const row = Math.min(127, Math.max(0, cur.row || low + 12));
      if (k === 'ArrowLeft' && e.shiftKey) { const n = noteAt(row, cur.step); if (n && n.dur > TICKS_PER_STEP) store.setNotes((ns) => ns.map((x) => (x === n ? { ...x, dur: x.dur - TICKS_PER_STEP } : x))); }
      else if (k === 'ArrowRight' && e.shiftKey) { const n = noteAt(row, cur.step); if (n) store.setNotes((ns) => ns.map((x) => (x === n ? { ...x, dur: Math.min(clip!.lengthTicks - x.tick, x.dur + TICKS_PER_STEP) } : x))); }
      else if (k === 'ArrowLeft') cur = { row, step: (cur.step - 1 + steps) % steps };
      else if (k === 'ArrowRight') cur = { row, step: (cur.step + 1) % steps };
      else if (k === 'ArrowUp') { cur = { row: Math.min(127, row + 1), step: cur.step }; if (cur.row >= low + ROWS) low = Math.min(127 - ROWS + 1, low + 12); }
      else if (k === 'ArrowDown') { cur = { row: Math.max(0, row - 1), step: cur.step }; if (cur.row < low) low = Math.max(0, low - 12); }
      else if (k === 'PageUp') low = Math.min(127 - ROWS + 1, low + 12);
      else if (k === 'PageDown') low = Math.max(0, low - 12);
      else if (k === 'Enter') {
        const n = noteAt(row, cur.step);
        if (n) store.setNotes((ns) => ns.filter((x) => x !== n));
        else store.setNotes((ns) => [...ns, { tick: cur.step * TICKS_PER_STEP, dur: len * TICKS_PER_STEP, pitch: row, vel: store.velocity }]);
      } else if (k === 'Backspace' || k === 'Delete') { const n = noteAt(row, cur.step); if (n) store.setNotes((ns) => ns.filter((x) => x !== n)); }
      else return;
    }
    e.preventDefault();
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="cv">
  <div class="head">
    <h1 style:color={t.color}>{t.name} / {clip?.name ?? 'EMPTY'}</h1>
    {#if clip}
      <span class="mono sub">{drum ? 'STEPS' : 'PIANO ROLL'} · {bars} BAR{bars > 1 ? 'S' : ''} · 1/16 · SWING {Math.round(store.project.swing * 100)}%</span>
      <div class="lens">
        <span class="label">LENGTH</span>
        {#each [1, 2, 4, 8, 16] as b (b)}
          <button class:on={bars === b} onclick={() => store.setClipBars(b)}>{b}</button>
        {/each}
      </div>
      <button class="launch" onclick={() => store.launch(store.track, store.scene)}>{tv?.slot === store.scene && store.playing ? 'STOP CLIP' : 'LAUNCH'}</button>
    {/if}
  </div>

  {#if !clip}
    <div class="emptyclip">
      <p>No clip in {t.name} slot {store.scene + 1}.</p>
      <button onclick={() => store.createClip()}>ENTER · NEW 1-BAR CLIP</button>
    </div>
  {:else if drum}
    {#if bars > 1}
      <nav class="bartabs" aria-label="Bar">
        {#each Array(bars) as _, b (b)}<button class:on={bar === b} onclick={() => (bar = b)}>BAR {b + 1}</button>{/each}
      </nav>
    {/if}
    <div class="steps">
      <span></span>
      {#each Array(16) as _, i (i)}
        {@const s = bar * 16 + i}
        <span class="num mono" class:beat={i % 4 === 0} class:now={s === playStep}>{s + 1}</span>
      {/each}
      {#each voices as v, row (v)}
        <span class="voice mono"><i style:background={t.color}></i>{v}</span>
        {#each Array(16) as _, i (i)}
          {@const s = bar * 16 + i}
          {@const n = stepAt(row, s)}
          <button class="step" class:alt={i % 8 >= 4} class:now={s === playStep} class:cursor={cur.row === row && cur.step === s}
            aria-label={`${v} step ${s + 1}${n ? ' on' : ''}`} aria-pressed={!!n}
            onclick={(e) => { cur = { row, step: s }; toggleStep(row, s, e.shiftKey); }}>
            {#if n}<span class="fill" style:height={`${Math.round(n.vel * 100)}%`} style:background={t.color} style:opacity={0.45 + n.vel / 2}></span>{/if}
          </button>
        {/each}
      {/each}
    </div>
    <p class="hint mono">ARROWS move · ENTER toggle · SHIFT+ENTER / SHIFT+CLICK velocity · new steps use velocity {Math.round(store.velocity * 100)} (- =)</p>
  {:else}
    <div class="roll" style:--steps={steps}>
      <div class="keys">
        {#each pitches as p (p)}
          <span class="pk mono" class:black={isBlack(p)} class:c={p % 12 === 0}>{p % 12 === 0 || p === cur.row ? pname(p) : ''}</span>
        {/each}
      </div>
      <div class="lanes">
        {#each pitches as p (p)}
          <div class="lane" class:black={isBlack(p)}>
            {#each Array(steps) as _, s (s)}
              {@const n = noteAt(p, s)}
              {@const head = n && n.tick === s * TICKS_PER_STEP}
              <button class="rc" class:bar={s % 16 === 0} class:beat={s % 4 === 0} class:on={!!n} class:head class:now={s === playStep} class:cursor={cur.row === p && cur.step === s}
                style:--c={t.color} style:--v={n ? 0.5 + n.vel / 2 : 1}
                aria-label={`${pname(p)} step ${s + 1}${n ? ' note' : ''}`}
                onpointerdown={(e) => rollDown(p, s, e)}></button>
            {/each}
          </div>
        {/each}
      </div>
    </div>
    <p class="hint mono">CLICK add (drag to lengthen) · CLICK a note to remove · ARROWS + ENTER · SHIFT+←/→ length · PGUP/PGDN octave · Z-row keys audition</p>
  {/if}
</div>

<style>
  .cv { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; padding: 18px; overflow: auto; }
  .head { display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap; }
  h1 { margin: 0; font-size: 30px; letter-spacing: -0.03em; }
  .sub { font-size: 12px; color: var(--muted); }
  .lens { display: flex; gap: 4px; align-items: center; margin-left: auto; }
  .lens button, .bartabs button { border: 0; border-radius: 6px; padding: 5px 9px; background: #1C1C22; color: var(--muted); font-family: var(--mono); font-size: 11px; font-weight: 700; }
  .lens button.on, .bartabs button.on { background: var(--text); color: var(--ground); }
  .launch { border: 0; border-radius: 8px; padding: 7px 12px; background: var(--green); color: var(--ground); font-family: var(--mono); font-weight: 800; font-size: 12px; }
  .bartabs { display: flex; gap: 4px; }
  .emptyclip { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; color: var(--soft); }
  .emptyclip button { border: 0; border-radius: 10px; padding: 12px 16px; background: var(--orange); color: var(--ground); font-family: var(--mono); font-weight: 800; }
  .steps { display: grid; grid-template-columns: 96px repeat(16, minmax(0, 1fr)); gap: 4px; }
  .num { text-align: center; font-size: 11px; font-weight: 800; color: #85858F; }
  .num.beat { color: var(--text); }
  .num.now { color: var(--orange); }
  .voice { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 800; }
  .voice i { width: 8px; height: 8px; border-radius: 2px; }
  .step { height: 38px; border-radius: 6px; border: 1px solid #1C1C22; background: var(--cell); display: flex; align-items: flex-end; overflow: hidden; padding: 0; }
  .step.alt { background: #0E0E11; }
  .step.now { border: 2px solid var(--orange); }
  .step.cursor { outline: 2px solid var(--text); outline-offset: -2px; }
  .fill { width: 100%; display: block; }
  .hint { margin: 0; font-size: 11px; color: var(--muted); }
  .roll { display: grid; grid-template-columns: 52px 1fr; border-radius: 12px; overflow: hidden; border: 1px solid var(--line); flex-shrink: 0; }
  .keys { display: flex; flex-direction: column; }
  .pk { height: 20px; display: flex; align-items: center; justify-content: flex-end; padding-right: 6px; font-size: 10px; font-weight: 800; background: #16161B; color: var(--muted); border-bottom: 1px solid var(--ground); }
  .pk.black { background: #0E0E11; }
  .pk.c { color: var(--text); }
  .lanes { display: flex; flex-direction: column; background: var(--panel); }
  .lane { height: 20px; display: grid; grid-template-columns: repeat(var(--steps), minmax(0, 1fr)); border-bottom: 1px solid #17171C; }
  .lane.black { background: #0C0C0F; }
  .rc { border: 0; padding: 0; background: transparent; border-left: 1px solid transparent; min-width: 0; }
  .rc.beat { border-left-color: #1E1E25; }
  .rc.bar { border-left-color: #34343E; }
  .rc.now { background: rgba(255, 107, 26, 0.12); }
  .rc.on { background: var(--c); opacity: var(--v); border-left-color: transparent; }
  .rc.head { box-shadow: inset 2px 0 0 #0A0A0C; }
  .rc.cursor { outline: 2px solid var(--text); outline-offset: -2px; }
</style>
