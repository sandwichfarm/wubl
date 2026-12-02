<script lang="ts">
  import { TICKS_PER_BAR } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';

  let { store, selected = [] }: { store: Store; selected?: readonly import('@wubl/engine').Note[] } = $props();
  const t = $derived(store.selectedTrack);
  const clip = $derived(store.selectedClip);
  const bars = $derived(clip ? Math.round(clip.lengthTicks / TICKS_PER_BAR) : 1);
  const only = $derived(selected.length ? selected : undefined);
  const tv = $derived(store.tracks[store.track]);
</script>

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
    <button class="launch" onclick={() => store.launch(store.track, store.scene)}>{tv?.slot === store.scene && store.playing ? '■ STOP' : '▶ LAUNCH'}</button>
    <div class="bars" role="group" aria-label="Clip length in bars">
      {#each [1, 2, 4, 8] as b (b)}<button class:on={bars === b} onclick={() => store.setClipBars(b)}>{b}</button>{/each}
    </div>
    <div class="tools">
      <button title="Transpose down a semitone (selection or all)" onclick={() => store.transpose(-1, only)}>-1</button>
      <button title="Transpose up a semitone" onclick={() => store.transpose(1, only)}>+1</button>
      <button title="Octave down" onclick={() => store.transpose(-12, only)}>-12</button>
      <button title="Octave up" onclick={() => store.transpose(12, only)}>+12</button>
      <button title="Quantise every note to 1/16" onclick={() => store.quantise()}>QUANT</button>
      <button title="Each note lasts until the next" onclick={() => store.legato()}>LEGATO</button>
    </div>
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
  .tools { grid-template-columns: repeat(2, 1fr); }
  .bars button, .tools button { height: 18px; border: 0; border-radius: 2px; background: #1C1C22; color: var(--soft); font: 700 9.5px var(--mono); }
  .bars button.on { background: var(--text); color: var(--ground); }
</style>
