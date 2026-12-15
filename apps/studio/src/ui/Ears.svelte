<script lang="ts">
  // EARS: what the last render measured (the agent's or the musician's), in numbers and bars a person can read.
  import type { Store } from '../state.svelte.ts';
  import { BANDS, render, summarise } from '../ears.ts';
  import { rangeOf } from '../agent/tools-ears.ts';

  let { store }: { store: Store } = $props();
  let busy = $state(false);
  let error = $state('');
  const s = $derived(store.ears);
  const fmt = (x: number | null | undefined, unit = '') => (x === null || x === undefined ? '—' : `${x > 0 && unit === ' dB' ? '+' : ''}${Math.round(x * 10) / 10}${unit}`);
  const bar = (db: number | null | undefined, lo = -30, hi = 0) => (db === null || db === undefined ? 0 : Math.max(0, Math.min(1, (db - lo) / (hi - lo))));
  const perBar = $derived(s ? s.perBar.map((b) => b.lufs) : []);
  const top = $derived(Math.max(-60, ...perBar.filter((x): x is number => x !== null)));

  async function go() {
    busy = true; error = '';
    try { store.ears = summarise(await render(store, rangeOf(store, undefined))); } catch (e) { error = e instanceof Error ? e.message : String(e); }
    busy = false;
  }
</script>

<div class="ears" data-ears>
  <div class="bar">
    <span class="t">{s ? s.label.toUpperCase() : 'NOTHING RENDERED YET'}</span>
    {#if s}<span class="m">{s.seconds}s · rendered in {s.renderMs} ms</span>{/if}
    <button disabled={busy} onclick={go} data-ears-render>{busy ? 'RENDERING…' : 'RENDER'}</button>
  </div>
  {#if error}<p class="err">{error}</p>{/if}
  {#if s}
    <div class="big">
      <div><b>{fmt(s.loudness.integrated_lufs)}</b><i>LUFS</i></div>
      <div class:hot={(s.loudness.true_peak_dbtp ?? -99) > -1}><b>{fmt(s.loudness.true_peak_dbtp)}</b><i>dBTP</i></div>
      <div><b>{fmt(s.loudness.crest_db)}</b><i>CREST dB</i></div>
      <div><b>{fmt(s.loudness.range_lu)}</b><i>LRA LU</i></div>
      <div><b>{fmt(s.stereo.width)}</b><i>WIDTH</i></div>
      <div class:hot={(s.stereo.correlation ?? 1) < 0}><b>{fmt(s.stereo.correlation)}</b><i>CORR</i></div>
    </div>
    <h4>BALANCE</h4>
    <div class="bands">
      {#each BANDS as b (b.name)}
        <div class="band"><span class="fill" style:height="{bar(s.spectrum.bands[b.name], -36, 0) * 100}%"></span><em>{b.name.replace('_', ' ')}</em><small>{fmt(s.spectrum.bands[b.name])}</small></div>
      {/each}
    </div>
    <h4>LOUDNESS PER BAR</h4>
    <div class="bars">
      {#each s.perBar as b (b.bar)}
        <span title="bar {b.bar}: {fmt(b.lufs)} LUFS" style:height="{bar(b.lufs, top - 18, top) * 100}%"></span>
      {/each}
    </div>
    <h4>TRACKS</h4>
    <ul class="stems">
      {#each s.stems as t (t.chain)}<li><span>{t.name}</span><span class="meter"><span style:width="{bar(t.lufs, -48, -6) * 100}%"></span></span><b>{fmt(t.lufs)}</b></li>{/each}
    </ul>
    {#if s.masking.length}
      <h4>CLASHES</h4>
      <ul class="obs">{#each s.masking.slice(0, 4) as m (m.a + m.b + m.band)}<li><b>{m.a}</b> × <b>{m.b}</b> in {m.band.replace('_', ' ')} · {m.segments.length} bars</li>{/each}</ul>
    {/if}
    {#if s.observations.length}
      <h4>HEARD</h4>
      <ul class="obs">{#each s.observations as o (o)}<li>{o}</li>{/each}</ul>
    {/if}
  {/if}
</div>

<style>
  .ears { padding: 10px 12px; overflow: auto; height: 100%; box-sizing: border-box; font: 11px var(--mono); color: var(--text); }
  .bar { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; }
  .t { font-weight: 700; letter-spacing: 0.08em; }
  .m { color: var(--muted); font-size: 10px; }
  .bar button { margin-left: auto; font: 600 10px var(--mono); background: var(--blue); color: #0A0A0C; border: 0; border-radius: 3px; padding: 4px 9px; cursor: pointer; }
  .err { color: var(--orange); }
  .big { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
  .big div { background: var(--card); border: 1px solid var(--line); border-radius: 4px; padding: 6px 8px; }
  .big b { display: block; font-size: 17px; }
  .big i { font-style: normal; color: var(--muted); font-size: 9px; letter-spacing: 0.1em; }
  .big .hot b { color: var(--orange); }
  h4 { margin: 12px 0 6px; font-size: 9px; letter-spacing: 0.14em; color: var(--muted); font-weight: 600; }
  .bands { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; height: 92px; }
  .band { position: relative; background: var(--cell); border-radius: 3px; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; }
  .band .fill { position: absolute; bottom: 26px; left: 3px; right: 3px; background: linear-gradient(var(--green), var(--blue)); border-radius: 2px; max-height: calc(100% - 28px); }
  .band em { font-style: normal; font-size: 8px; color: var(--soft); text-transform: uppercase; }
  .band small { font-size: 8px; color: var(--muted); }
  .bars { display: flex; align-items: flex-end; gap: 2px; height: 48px; background: var(--cell); border-radius: 3px; padding: 3px; }
  .bars span { flex: 1; background: var(--blue); border-radius: 1px; min-height: 1px; }
  .stems { list-style: none; padding: 0; margin: 0; }
  .stems li { display: grid; grid-template-columns: 70px 1fr 44px; gap: 6px; align-items: center; padding: 2px 0; }
  .meter { background: var(--cell); height: 6px; border-radius: 3px; overflow: hidden; }
  .meter span { display: block; height: 100%; background: var(--green); }
  .stems b { text-align: right; font-weight: 500; }
  .obs { margin: 0; padding-left: 14px; color: var(--soft); line-height: 1.5; }
</style>
