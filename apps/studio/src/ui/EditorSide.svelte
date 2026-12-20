<script lang="ts">
  import { liveControl } from './live-control.ts';
  import { MAX_CLIP_BARS, meterBar, TICKS_PER_BAR, validMeter, type MeterUnit } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';

  let { store, selected = [] }: { store: Store; selected?: readonly import('@wubl/engine').Note[] } = $props();
  const t = $derived(store.selectedTrack);
  const clip = $derived(store.selectedClip);
  const barTicks = $derived(clip?.meter ? meterBar(clip.meter) : TICKS_PER_BAR);
  const bars = $derived(clip ? Math.round(clip.lengthTicks / barTicks * 100) / 100 : 1);
  const meterText = $derived(clip?.meter ? `${clip.meter.groups?.join('+') ?? clip.meter.beats}/${clip.meter.unit}` : '4/4');
  const detached = $derived(!!store.selectedRegion?.clip);
  const inputKey = (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); };
  function changeLength(input: HTMLInputElement) {
    const next = input.valueAsNumber;
    if (Number.isInteger(next) && next >= 1 && next <= MAX_CLIP_BARS) store.setClipBars(next);
    else input.value = String(bars);
  }
  function changeMeter(input: HTMLInputElement) {
    if (!clip) return;
    const match = /^(\d+(?:\+\d+)*)\s*\/\s*(\d+)$/.exec(input.value.trim());
    const groups = match?.[1]?.split('+').map(Number) ?? [];
    const beats = groups.reduce((a, b) => a + b, 0);
    const unit = Number(match?.[2]) as MeterUnit;
    const meter = { beats, unit, ...(groups.length > 1 ? { groups } : {}) };
    if (!validMeter({ bar: 1, ...meter })) {
      store.flash('Enter a clip meter such as 6/8 or 2+2+3/8');
      input.value = meterText;
    } else if (input.value.trim() !== meterText) store.setSelectedClip({ ...clip, meter });
  }
  const only = $derived(selected.length ? selected : undefined);
  const tv = $derived(store.tracks[store.track]);
  import { gridTicks, QUANT_GRIDS } from '../quantise.ts';
  let qOpen = $state(false);
  let qDiv = $state(16), qTrip = $state(false), qStrength = $state(100), qEnds = $state<'keep' | 'snap'>('keep');
  function applyQuant() {
    store.quantise(gridTicks(qDiv), { triplet: qTrip, strength: qStrength / 100, ends: qEnds });
    qOpen = false;
  }
</script>

<svelte:window onkeydown={(e) => { if (qOpen && e.key === 'Escape') { qOpen = false; e.stopPropagation(); } }} />

<div class="side">
  <span class="label">CHAIN</span>
  {#each [t.instrument, ...t.effects] as d, slot (d?.id ?? `e${slot}`)}
    {#if d}
      {@const info = store.info(d)}
      <button class="mod" class:sel={store.deviceSlot === slot} class:bypass={d.bypass} style:--c={slot === 0 ? t.color : 'var(--line2)'}
        onclick={() => store.selectModule(slot)}>
        <span class="dot" class:ok={info?.status === 'streaming'} class:warn={info?.status === 'starved'} class:bad={info?.status === 'stopped'}></span>{store.hello(d)?.name ?? d.kind.slice(0, 8)}
      </button>
    {/if}
  {/each}
  {#if !t.instrument}<span class="empty">no instrument</span>{/if}
  {#if clip}
    <span class="label sp">CLIP</span>
    {#if !detached}<button class="launch" {...liveControl(store)} onclick={() => store.launch(store.track, store.scene)}>{tv?.slot === store.scene && store.playing ? '■ STOP' : '▶ LAUNCH'}</button>{/if}
    <div class="bars" role="group" aria-label="Clip length in bars">
      {#each [1, 2, 4, 8] as b (b)}<button class:on={bars === b} onclick={() => store.setClipBars(b)}>{b}</button>{/each}
    </div>
    <label class="clip-value"><span>BARS</span><input aria-label="Clip bars" type="number" min="1" max={MAX_CLIP_BARS} value={bars} onkeydown={inputKey} onchange={e => changeLength(e.currentTarget)} /></label>
    <label class="clip-value"><span>METER</span><input aria-label="Clip meter" title="Use 6/8 or 2+2+3/8 for grouped beats" value={meterText} maxlength="64" onkeydown={inputKey} onchange={e => changeMeter(e.currentTarget)} /></label>
    <div class="tools">
      <button title="Transpose down a semitone (selection or all)" onclick={() => store.transpose(-1, only)}>-1</button>
      <button title="Transpose up a semitone" onclick={() => store.transpose(1, only)}>+1</button>
      <button title="Octave down" onclick={() => store.transpose(-12, only)}>-12</button>
      <button title="Octave up" onclick={() => store.transpose(12, only)}>+12</button>
      <button class:on={qOpen} title="Quantise: grid, strength and note ends" aria-expanded={qOpen} onclick={() => (qOpen = !qOpen)}>QUANT</button>
      <button title="Each note lasts until the next" onclick={() => store.legato()}>LEGATO</button>
    </div>
    {#if qOpen}
      <div class="quant" role="dialog" aria-label="Quantise">
        <div class="qh">QUANTISE</div>
        <div class="qrow"><span>GRID</span><div class="seg">
          {#each QUANT_GRIDS as d (d)}<button class:on={qDiv === d} onclick={() => (qDiv = d)}>1/{d}</button>{/each}
          <button class:on={qTrip} title="Triplet grid" onclick={() => (qTrip = !qTrip)}>T</button>
        </div></div>
        <div class="qrow"><span>STRENGTH</span><div class="seg">
          {#each [50, 75, 100] as v (v)}<button class:on={qStrength === v} onclick={() => (qStrength = v)}>{v}</button>{/each}
        </div></div>
        <div class="qrow"><span>ENDS</span><div class="seg">
          <button class:on={qEnds === 'keep'} title="Notes keep their length" onclick={() => (qEnds = 'keep')}>KEEP</button>
          <button class:on={qEnds === 'snap'} title="Note ends move to the grid too" onclick={() => (qEnds = 'snap')}>SNAP</button>
        </div></div>
        <div class="qfoot"><button class="apply" onclick={applyQuant}>APPLY</button></div>
      </div>
    {/if}
  {/if}
</div>

<style>
  .side { width: 116px; flex-shrink: 0; border-right: 1px solid var(--line); padding: 6px; display: flex; flex-direction: column; gap: 3px; background: var(--panel); overflow: auto; font-family: var(--mono); }
  .sp { margin-top: 6px; }
  .mod { height: 22px; display: flex; align-items: center; gap: 6px; padding: 0 6px; border-radius: 2px; background: var(--card); border: 1px solid var(--line); font: 700 10.5px var(--mono); text-align: left; white-space: nowrap; overflow: hidden; }
  .mod.sel { border-color: var(--c); background: #1C1C22; }
  .mod.bypass { opacity: 0.45; text-decoration: line-through; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--blue); flex-shrink: 0; }
  .dot.ok { background: var(--green); }
  .dot.warn { background: var(--yellow); }
  .dot.bad { background: var(--pink); }
  .empty { font-size: 10px; color: var(--muted); }
  .launch { height: 22px; border: 0; border-radius: 2px; background: var(--green); color: var(--ground); font: 800 10px var(--mono); }
  .bars, .tools { display: grid; grid-template-columns: repeat(4, 1fr); gap: 2px; }
  .clip-value { display: flex; align-items: center; gap: 5px; font: 800 9px var(--mono); color: var(--muted); }
  .clip-value span { width: 34px; }
  .clip-value input { flex: 1; min-width: 0; width: 0; height: 18px; border: 1px solid var(--line); border-radius: 2px; padding: 0 3px; background: var(--card); color: var(--text); font: inherit; }
  .tools { grid-template-columns: repeat(2, 1fr); }
  .bars button, .tools button { height: 18px; border: 0; border-radius: 2px; background: #1C1C22; color: var(--soft); font: 700 9.5px var(--mono); }
  .side { position: relative; }
  .tools button.on { background: var(--text); color: var(--ground); }
  .quant { position: fixed; z-index: 40; width: 208px; margin-top: -170px; margin-left: 0; background: var(--panel); border: 1px solid var(--line2); border-radius: 3px; padding: 8px 8px 6px; display: flex; flex-direction: column; gap: 6px; }
  .qh { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .qrow { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .qrow > span { font: 700 9.5px var(--mono); letter-spacing: 0.08em; color: var(--soft); }
  .seg { display: flex; gap: 2px; }
  .seg button { height: 18px; min-width: 22px; padding: 0 4px; border: 1px solid var(--line); border-radius: 2px; background: var(--card); color: var(--soft); font: 700 9.5px var(--mono); }
  .seg button.on { background: var(--text); color: var(--ground); border-color: var(--text); }
  .qfoot { display: flex; justify-content: flex-end; border-top: 1px solid var(--line); padding-top: 6px; }
  .apply { height: 20px; padding: 0 10px; border: 0; border-radius: 2px; background: var(--orange, #FF6B1A); color: var(--ground); font: 800 10px var(--mono); }
  .bars button.on { background: var(--text); color: var(--ground); }
</style>
