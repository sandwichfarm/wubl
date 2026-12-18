<script lang="ts">
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { RETURN_A } from '@wubl/engine';
  import { exportAndDownload, loopRange, stemTracks, TAILS, type ExportAs, type ExportWhat } from '../export.ts';

  let { store, onclose }: { store: Store; onclose: () => void } = $props();

  $effect(() => { untrack(() => store.overlay++); return () => untrack(() => store.overlay--); });

  let what = $state<ExportWhat>('song');
  let as = $state<ExportAs>('mix');
  let tail = $state<number>(2);
  const eligible = $derived(stemTracks(store));
  let picked = $state<Set<number>>(new Set(untrack(() => stemTracks(store))));
  const hasLoop = $derived(!!loopRange(store));
  const stems = $derived(as !== 'mix');
  const count = $derived(eligible.filter((t) => picked.has(t)).length);

  const toggle = (t: number) => { const s = new Set(picked); if (s.has(t)) s.delete(t); else s.add(t); picked = s; };

  async function go() {
    try {
      await exportAndDownload(store, { what, as, tail, tracks: eligible.filter((t) => picked.has(t)) });
      onclose();
    } catch (e) { store.flash(e instanceof Error ? e.message : String(e)); }
  }
  function onkey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); onclose(); }
    else if (e.key === 'Enter' && store.exportProgress === null) { e.preventDefault(); void go(); }
  }
  const startBar = $derived(what === 'loop' ? store.meter.bar(loopRange(store)?.startTick ?? 0) : 1);
</script>

<div class="scrim" role="presentation" onpointerdown={() => { if (store.exportProgress === null) onclose(); }}></div>
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="export" role="dialog" aria-label="Export" tabindex="-1" onkeydown={onkey}>
  <div class="top"><span class="lbl">EXPORT</span><span class="lbl">⌘E</span></div>
  <div class="opt"><span>WHAT</span><span class="seg">
    {#each [['song', 'SONG'], ['scene', 'SCENE'], ['loop', 'LOOP']] as [v, l] (v)}
      <button class:on={what === v} disabled={v === 'loop' && !hasLoop} title={v === 'loop' && !hasLoop ? 'draw the loop brace on the timeline first' : ''} onclick={() => (what = v as ExportWhat)}>{l}</button>
    {/each}
  </span></div>
  <div class="opt"><span>AS</span><span class="seg">
    {#each [['mix', 'MIX'], ['stems', 'STEMS'], ['mix+stems', 'MIX + STEMS']] as [v, l] (v)}
      <button class:on={as === v} onclick={() => (as = v as ExportAs)}>{l}</button>
    {/each}
  </span></div>
  <div class="opt"><span>TAIL</span><span class="seg">
    {#each TAILS as s (s)}<button class:on={tail === s} onclick={() => (tail = s)}>{s}s</button>{/each}
  </span></div>
  <div class="tracks" class:off={!stems}>
    {#each store.project.tracks as tr, i (tr.id)}
      {@const can = eligible.includes(i)}
      <button class="tr" disabled={!stems || !can} onclick={() => toggle(i)} data-stem={tr.name}>
        <span class="sw" style:background={tr.color}></span>
        <span class="nm">{tr.name}</span>
        <span class="meta">{can ? (picked.has(i) ? '✓ post-fader' : '— skip') : 'no instrument'}</span>
      </button>
    {/each}
    {#each eligible.filter((t) => t >= RETURN_A) as ring (ring)}
      {@const b = store.returnBus(ring - RETURN_A)}
      <button class="tr" disabled={!stems} onclick={() => toggle(ring)} data-stem={`RETURN ${b.name}`}>
        <span class="sw" style:background={b.color}></span>
        <span class="nm">RETURN {b.name}</span>
        <span class="meta">{picked.has(ring) ? '✓ post-fader' : '— skip'}</span>
      </button>
    {/each}
  </div>
  <div class="foot">
    <span class="meta">{stems ? `one WAV per track${as === 'mix+stems' ? ' + the mix' : ''}, same length, start at bar ${startBar}` : `one stereo WAV, start at bar ${startBar}`}</span>
    <button class="hot" disabled={store.exportProgress !== null || (stems && count === 0)} onclick={go}>
      {store.exportProgress === null ? 'EXPORT' : `${Math.round(store.exportProgress * 100)}%`}
    </button>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 40; }
  .export { position: fixed; z-index: 41; right: 180px; top: 130px; width: 400px; background: var(--panel); border: 1px solid var(--line2); outline: none;
    /* A big song has more tracks than the window has room for: the dialog stops at the window's bottom edge and
       only the track list scrolls, so the options and the EXPORT button stay on screen. */
    max-height: calc(100vh - 150px); display: flex; flex-direction: column; }
  .export > * { flex: none; }
  .top { display: flex; justify-content: space-between; padding: 10px 12px 6px; }
  .lbl { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .opt { display: flex; justify-content: space-between; align-items: center; padding: 4px 12px; font: 700 11px var(--mono); }
  .seg { display: flex; gap: 3px; }
  button { background: transparent; border: 1px solid var(--line2); color: var(--text); font: 700 10px var(--mono); padding: 4px 7px; }
  button.on { background: var(--text); color: #0a0a0c; }
  button:disabled { opacity: 0.4; }
  .hot { background: var(--orange); border-color: var(--orange); color: #0a0a0c; padding: 6px 10px; }
  .export > .tracks { flex: 0 1 auto; min-height: 60px; overflow-y: auto; overscroll-behavior: contain; }
  .tracks { margin: 8px 6px 0; border-top: 1px solid var(--line2); border-bottom: 1px solid var(--line2); padding: 4px 0; }
  .tracks.off { opacity: 0.45; }
  .tr { display: flex; width: 100%; border: 0; align-items: center; gap: 8px; padding: 4px 6px; text-align: left; }
  .tr:disabled { opacity: 1; }
  .sw { width: 8px; height: 8px; }
  .nm { flex: 1; font: 700 11px var(--mono); }
  .meta { color: var(--muted); font: 400 10px var(--mono); }
  .foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 8px 12px 10px; }
</style>
