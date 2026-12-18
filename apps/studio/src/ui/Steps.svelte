<script lang="ts">
  import { meterBar, meterBeat, meterGroups, TICKS_PER_STEP, type Note } from '@wubl/engine';
  import type { PaneId, Store } from '../state.svelte.ts';
  import EditorSide from './EditorSide.svelte';

  let { store, pane }: { store: Store; pane: PaneId } = $props();
  const t = $derived(store.selectedTrack);
  const clip = $derived(store.selectedClip);
  /** A sliced audio clip: one row per slice (note 36 + i plays slice i). */
  const sliced = $derived(clip?.audio?.slices && clip.audio.slices.length > 1 ? clip.audio.slices.length : 0);
  const voices = $derived(sliced ? Array.from({ length: sliced }, (_, i) => `SLICE ${i + 1} · ${36 + i}`) : (store.hello(t.instrument)?.voices ?? ['KICK', 'SNARE', 'CH', 'OH', 'CLAP', 'RIM', 'TOM', 'PERC']));
  const meter = $derived(clip?.meter);
  const stepTicks = $derived(meter ? Math.min(TICKS_PER_STEP, meterBeat(meter)) : TICKS_PER_STEP);
  const perBar = $derived(meter ? meterBar(meter) / stepTicks : 16);
  const pulses = $derived.by(() => {
    if (!meter) return [0, 4, 8, 12];
    let at = 0;
    return meterGroups(meter).map(size => {
      const first = at;
      at += size * meterBeat(meter) / stepTicks;
      return first;
    });
  });
  const steps = $derived(clip ? Math.ceil(clip.lengthTicks / stepTicks) : 16);
  const bars = $derived(Math.ceil(steps / perBar));
  const tv = $derived(store.tracks[store.track]);
  const playStep = $derived(tv && tv.slot === store.scene && store.playing ? Math.floor(tv.progress * steps) : -1);
  let bar = $state(0);
  let cur = $state({ row: 0, step: 0 });

  $effect(() => { if (bar >= bars) bar = 0; if (cur.step >= steps) cur = { ...cur, step: steps - 1 }; });
  // Follow the playhead's bar while playing, unless the cursor is being used.
  $effect(() => { if (playStep >= 0 && store.focus !== pane) bar = Math.floor(playStep / perBar); });

  function stepAt(voice: number, step: number): Note | undefined {
    // Slice notes (transients) can sit between steps: a step shows the note that starts within it.
    return clip?.notes.find((n) => n.pitch === 36 + voice && (sliced ? Math.floor(n.tick / stepTicks) === step : n.tick === step * stepTicks));
  }
  function toggle(voice: number, step: number, cycle = false) {
    const existing = stepAt(voice, step);
    if (existing && cycle) {
      const next = existing.vel > 0.9 ? 0.75 : existing.vel > 0.6 ? 0.45 : 1;
      store.setNotes((ns) => ns.map((n) => (n === existing ? { ...n, vel: next } : n)));
      return;
    }
    if (existing) store.setNotes((ns) => ns.filter((n) => n !== existing));
    else store.setNotes((ns) => [...ns, { tick: step * stepTicks, dur: Math.min(stepTicks, (clip?.lengthTicks ?? steps * stepTicks) - step * stepTicks), pitch: 36 + voice, vel: store.velocity }]);
  }
  function vel(voice: number, step: number, d: number) {
    const n = stepAt(voice, step);
    if (n) store.setNotes((ns) => ns.map((x) => (x === n ? { ...x, vel: Math.min(1, Math.max(0.05, Math.round((x.vel + d) * 100) / 100)) } : x)), 'step-vel');
  }

  $effect(() => {
    store.keyHandlers[pane] = (e, note) => {
      if (!clip) { if (e.key === 'Enter') { store.createClip(); return true; } return false; }
      if (note !== null) {
        // Step entry: the note picks a voice (C = first voice), written at the cursor.
        if (!store.rec) return false;
        const v = ((note % 12) + 12) % 12;
        if (v < voices.length) { if (!stepAt(v, cur.step)) toggle(v, cur.step); cur = { row: v, step: (cur.step + 1) % steps }; bar = Math.floor(cur.step / perBar); }
        return true;
      }
      const k = e.key;
      if ((k === 'ArrowUp' || k === 'ArrowDown') && e.altKey) { vel(cur.row, cur.step, k === 'ArrowUp' ? 0.05 : -0.05); return true; }
      if (k === 'ArrowLeft') cur = { ...cur, step: (cur.step - 1 + steps) % steps };
      else if (k === 'ArrowRight') cur = { ...cur, step: (cur.step + 1) % steps };
      else if (k === 'ArrowUp') cur = { ...cur, row: (cur.row - 1 + voices.length) % voices.length };
      else if (k === 'ArrowDown') cur = { ...cur, row: (cur.row + 1) % voices.length };
      else if (k === 'Enter') toggle(cur.row, cur.step, e.shiftKey);
      else if (k === 'Backspace' || k === 'Delete') { const n = stepAt(cur.row, cur.step); if (n) store.setNotes((ns) => ns.filter((x) => x !== n)); }
      else return false;
      bar = Math.floor(cur.step / perBar);
      return true;
    };
    return () => { delete store.keyHandlers[pane]; };
  });
</script>

<div class="ed">
  <EditorSide {store} />
  {#if !clip}
    {#if t.group}<div class="empty"><p>{t.name} is a group: it mixes the tracks inside it and holds no clips.</p></div>{:else}<div class="empty"><p>No clip in {t.name} slot {store.scene + 1}.</p><button onclick={() => store.createClip()}>ENTER · NEW 1-BAR CLIP</button></div>{/if}
  {:else}
    <div class="main">
      {#if bars > 1}
        <nav class="bartabs" aria-label="Bar">{#each Array(bars) as _, b (b)}<button class:on={bar === b} onclick={() => (bar = b)}>BAR {b + 1}</button>{/each}</nav>
      {/if}
      <div class="steps" style:--columns={perBar} style:--step-min={perBar > 24 ? '16px' : '0px'} class:sliced={!!sliced} data-steps-slices={sliced || undefined}>
        <span></span>
        {#each Array(perBar) as _, i (i)}
          {@const s = bar * perBar + i}
          <span class="num" class:beat={pulses.includes(i)} class:now={s === playStep}>{s + 1}</span>
        {/each}
        {#each voices as v, row (v)}
          <span class="voice"><i style:background={t.color}></i>{v}</span>
          {#each Array(perBar) as _, i (i)}
            {@const s = bar * perBar + i}
            {@const n = stepAt(row, s)}
            <button class="step" class:alt={pulses.filter(p => p <= i).length % 2 === 0} class:now={s === playStep} class:cursor={store.focus === pane && cur.row === row && cur.step === s} tabindex="-1" disabled={s >= steps}
              aria-label={`${v} step ${s + 1}${n ? ' on' : ''}`} aria-pressed={!!n}
              onclick={(e) => { cur = { row, step: s }; toggle(row, s, e.shiftKey); }}
              onwheel={(e) => { if (n) { e.preventDefault(); vel(row, s, e.deltaY < 0 ? 0.05 : -0.05); } }}>
              {#if n}<span class="fill" style:height={`${Math.round(n.vel * 100)}%`} style:background={t.color}></span>{/if}
            </button>
          {/each}
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .ed { flex: 1; min-height: 0; display: flex; }
  .empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: var(--soft); font-size: 13px; }
  .empty button { border: 0; border-radius: 3px; padding: 8px 12px; background: var(--orange); color: var(--ground); font: 800 11px var(--mono); }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 4px 6px; gap: 4px; overflow: auto; font-family: var(--mono); }
  .bartabs { display: flex; gap: 2px; }
  .bartabs button { border: 0; border-radius: 2px; padding: 2px 8px; background: #1C1C22; color: var(--muted); font: 700 9.5px var(--mono); }
  .bartabs button.on { background: var(--text); color: var(--ground); }
  .steps { flex: 1; display: grid; grid-template-columns: 70px repeat(var(--columns), minmax(var(--step-min), 1fr)); grid-auto-rows: minmax(16px, 1fr); gap: 2px; }
  .steps.sliced { grid-template-columns: 104px repeat(var(--columns), minmax(var(--step-min), 1fr)); }
  .num { text-align: center; font-size: 9.5px; font-weight: 800; color: #5A5A66; }
  .num.beat { color: var(--text); }
  .num.now { color: var(--orange); }
  .voice { display: flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 800; white-space: nowrap; overflow: hidden; }
  .voice i { width: 6px; height: 6px; }
  .step { border: 0; border-radius: 2px; background: var(--cell); display: flex; align-items: flex-end; overflow: hidden; padding: 0; }
  .step.alt { background: #0E0E11; }
  .step.now { box-shadow: inset 0 0 0 1px var(--orange); }
  .step.cursor { box-shadow: inset 0 0 0 2px var(--text); }
  .fill { width: 100%; display: block; opacity: 0.9; }
</style>
