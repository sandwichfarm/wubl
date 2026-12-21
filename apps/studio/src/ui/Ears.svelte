<script lang="ts">
  // EARS: what the last render measured (the agent's or the musician's), in numbers and bars a person can read.
  import { liveControl } from './live-control.ts';
  import { widthStory } from '../analysis/audio.ts';
  import { contextOf, normalizeBrief, normalizeTargets } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';
  import { BANDS, reassess, render, summarise } from '../ears.ts';
  import { rangeOf } from '../agent/tools-ears.ts';
  import { PROFILES, type Stance } from '../analysis/judge.ts';

  let { store }: { store: Store } = $props();
  const busy = $derived(store.earsJob !== null);
  let error = $state('');
  const s = $derived(store.ears);
  const fmt = (x: number | null | undefined, unit = '') => (x === null || x === undefined ? '—' : `${x > 0 && unit === ' dB' ? '+' : ''}${Math.round(x * 10) / 10}${unit}`);
  const bar = (db: number | null | undefined, lo = -30, hi = 0) => (db === null || db === undefined ? 0 : Math.max(0, Math.min(1, (db - lo) / (hi - lo))));
  const perBar = $derived(s ? s.perBar.map((b) => b.lufs) : []);
  const top = $derived(Math.max(-60, ...perBar.filter((x): x is number => x !== null)));
  // Read against the brief as it is now, so changing the genre, the targets or the profile re-reads the last render.
  const brief = $derived(contextOf(store.project).brief);
  const a = $derived(s ? reassess(s, brief) : null);
  const m = (id: string) => a?.measured.find((x) => x.id === id);
  const shaky = (id: string) => (m(id)?.reliability ?? 1) < 0.5;
  // Clashes have their own list below; the rest of the readings go here.
  const readings = $derived(a ? a.readings.filter((r) => !r.about.includes('masking')) : []);
  const caveats = $derived(a ? a.measured.filter((x) => x.caveat && x.value !== null) : []);
  const STANCE: Record<Stance, string> = { technical: 'TECH', outside: 'OUTSIDE', warned: 'BRIEF ✕', intended: 'BRIEF ✓', info: 'NOTE' };
  const profileChoice = $derived(brief?.targets?.profile ?? '');
  function setProfile(id: string) {
    store.editContext((c) => {
      const targets = normalizeTargets({ ...(c.brief?.targets ?? {}), profile: id || undefined });
      return { ...c, brief: normalizeBrief({ ...(c.brief ?? {}), targets }) };
    }, 'analysis profile');
  }

  async function go() {
    if (busy) return;
    error = '';
    const request = new AbortController();
    store.earsJob = { request };
    const epoch = store.projectEpoch;
    try {
      const audio = await render(store, rangeOf(store, undefined), { signal: request.signal });
      store.earsJob = { request, label: audio.label };
      const summary = await summarise(audio, request.signal);
      if (epoch === store.projectEpoch) store.ears = summary;
    } catch (e) {
      if (!request.signal.aborted) error = e instanceof Error ? e.message : String(e);
    } finally {
      store.earsJob = null;
    }
  }
</script>

<div class="ears" data-ears>
  <div class="bar">
    {#if store.earsJob?.label !== undefined}
      <span class="t">{store.earsJob.label.toUpperCase()}</span>
      <button onclick={() => store.earsJob?.request.abort()} data-ears-cancel>ANALYSING · CANCEL</button>
    {:else}
      <span class="t">{s ? s.label.toUpperCase() : 'NOTHING RENDERED YET'}</span>
      {#if s}<span class="m">{s.seconds}s · rendered in {s.renderMs} ms</span>{/if}
      <button {...liveControl(store)} disabled={busy && !store.liveRender} onclick={go} data-ears-render>{busy ? 'RENDERING…' : 'RENDER'}</button>
    {/if}
  </div>
  {#if error}<p class="err">{error}</p>{/if}
  {#if s}
    <h4>{busy ? 'PREVIOUS MEASUREMENT' : 'MEASURED'}</h4>
    <div class="big">
      {#each [['lufs', s.loudness.integrated_lufs, 'LUFS'], ['true_peak', s.loudness.true_peak_dbtp, 'dBTP'], ['crest', s.loudness.crest_db, 'CREST dB'], ['lra', s.loudness.range_lu, 'LRA LU'], ['width', s.stereo.width, 'WIDTH'], ['correlation', s.stereo.correlation, 'CORR']] as [id, v, label] (id)}
        <div class:hot={(id === 'true_peak' && ((v as number | null) ?? -99) > -1) || (id === 'correlation' && ((v as number | null) ?? 1) < 0)} class:shaky={shaky(id as string)} title={m(id as string)?.caveat ?? `reliability ${m(id as string)?.reliability ?? '—'}`}>
          <b>{fmt(v as number | null)}{#if shaky(id as string)}<sup>?</sup>{/if}</b><i>{label}</i>
        </div>
      {/each}
    </div>
    {#if caveats.length}
      <ul class="cav" data-ears-caveats>{#each caveats as c (c.id)}<li><b>{c.id.replace('_', ' ').toUpperCase()}</b> {c.reliability < 0.5 ? 'not read: ' : ''}{c.caveat}</li>{/each}</ul>
    {/if}
    {#if a}
      <h4>READINGS</h4>
      <div class="against" data-ears-against>
        <span>judged against <b>{a.context.against.name}</b> · {a.context.against.from}{a.context.repeating ? ' · repeating passage' : ''}</span>
        <select value={profileChoice} onchange={(e) => setProfile((e.currentTarget as HTMLSelectElement).value)} title="Profile to judge against (saved in the brief's targets)">
          <option value="">auto (from genre)</option>
          {#each PROFILES as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
        </select>
      </div>
      {#if Object.keys(a.context.intent.wants).length || Object.keys(a.context.intent.avoids).length}
        <p class="intent">brief asks for {Object.entries(a.context.intent.wants).map(([k, w]) => `${k.replace('_', ' ')} (${w.join(', ')})`).join(' · ') || 'nothing measurable'}{#if Object.keys(a.context.intent.avoids).length}; avoid {Object.entries(a.context.intent.avoids).map(([k, w]) => `${k.replace('_', ' ')} (${w.join(', ')})`).join(' · ')}{/if}</p>
      {/if}
      {#if readings.length}
        <ul class="readings" data-ears-readings>
          {#each readings as r, i (i)}
            <li class={r.stance}><span class="tag">{STANCE[r.stance]}</span><span class="conf" title="confidence {r.confidence}"><span style:width="{r.confidence * 100}%"></span></span><span class="txt">{r.text}</span></li>
          {/each}
        </ul>
      {:else}<p class="dim">Nothing stands out against {a.context.against.name}.</p>{/if}
      <p class="dim">Readings inform your judgement; they are not verdicts.</p>
    {/if}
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
    {#if s.stereoBands?.length}
      <h4>STEREO BY BAND <small>width (side ÷ mid) · correlation</small></h4>
      <div class="bands sb" data-ears-stereo>
        {#each s.stereoBands as b (b.band)}
          <div class="band" title="{b.band}: width {fmt(b.width)} · correlation {fmt(b.correlation)} · mono loss {fmt(b.mono_loss_db)} dB · {fmt(b.share_db)} dB of the energy"><span class="fill" class:neg={(b.correlation ?? 1) < 0} style:height="{Math.min(1, (b.width ?? 0) / 1) * 100}%" style:opacity={0.35 + 0.65 * Math.min(1, 10 ** ((b.share_db ?? -60) / 10) * 3)}></span><em>{b.band.replace('_', ' ')}</em><small>{fmt(b.width)}</small></div>
        {/each}
      </div>
      <p class="story">{widthStory(s.stereo.width, s.stereoBands, s.image)}</p>
      {#if s.image.length}
        <ul class="stems img">{#each s.image.slice(0, 5) as t (t.name)}<li><span>{t.name}</span><span class="meter two"><span class="side" style:width="{t.side_share * 100}%"></span><span class="mid" style:width="{t.mid_share * 100}%"></span></span><b>{Math.round(t.side_share * 100)}/{Math.round(t.mid_share * 100)}</b></li>{/each}</ul>
        <p class="hint">share of the side / mid energy, %</p>
      {/if}
    {/if}
    {#if s.maskingInTime?.length}
      <h4>MASKING OVER TIME <small>perceptual estimate, uncalibrated</small></h4>
      <ul class="mit" data-ears-masking>{#each s.maskingInTime.slice(0, 4) as m (m.a + m.b + m.band)}<li><span class="kind" class:bur={m.kind === 'buries'}>{m.kind === 'buries' ? 'BURIES' : 'COMPETE'}</span><b>{m.a}</b> × <b>{m.b}</b> · {m.band.replace('_', ' ')}<span class="meter"><span style:width="{m.perceptual * 100}%"></span></span><small>{m.why}</small></li>{/each}</ul>
    {:else if s.masking.length}
      <h4>CLASHES</h4>
      <ul class="obs">{#each s.masking.slice(0, 4) as m (m.a + m.b + m.band)}<li><b>{m.a}</b> × <b>{m.b}</b> in {m.band.replace('_', ' ')} · {m.segments.length} bars</li>{/each}</ul>
    {/if}
    {#if s.notRunning?.length}<p class="warn">Not running while this rendered: {s.notRunning.join(', ')}. Their stems are silence, not music.</p>{/if}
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
  .big .shaky b { color: var(--muted); }
  .big sup { font-size: 9px; margin-left: 2px; color: var(--orange); }
  .cav { list-style: none; margin: 6px 0 0; padding: 0; color: var(--muted); font-size: 10px; line-height: 1.45; }
  .cav b { color: var(--soft); font-weight: 600; margin-right: 4px; }
  .against { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; color: var(--muted); font-size: 10px; margin-bottom: 6px; }
  .against span { flex: 1 1 260px; }
  .against b { color: var(--text); font-weight: 600; }
  .against select { max-width: 190px; font: 10px var(--mono); background: var(--card); color: var(--text); border: 1px solid var(--line); border-radius: 3px; padding: 2px 4px; }
  .intent { margin: 0 0 6px; color: var(--soft); font-size: 10px; }
  .readings { list-style: none; margin: 0; padding: 0; }
  .readings li { display: grid; grid-template-columns: 62px 34px 1fr; gap: 6px; align-items: start; padding: 3px 0; border-bottom: 1px solid var(--line); line-height: 1.45; color: var(--soft); }
  .tag { font-size: 8px; letter-spacing: 0.08em; font-weight: 700; padding: 1px 4px; border-radius: 2px; background: var(--cell); color: var(--muted); text-align: center; margin-top: 2px; }
  .technical .tag { color: var(--orange); }
  .warned .tag { color: var(--orange); }
  .intended .tag { color: var(--green); }
  .outside .tag { color: var(--blue); }
  .conf { height: 4px; background: var(--cell); border-radius: 2px; overflow: hidden; margin-top: 6px; }
  .conf span { display: block; height: 100%; background: var(--soft); }
  .dim { color: var(--muted); font-size: 10px; margin: 6px 0 0; }
  h4 small { letter-spacing: 0; color: var(--muted); font-weight: 400; margin-left: 6px; }
  .sb { height: 64px; }
  .sb .fill.neg { background: var(--orange); }
  .story { margin: 6px 0; color: var(--soft); line-height: 1.45; }
  .meter.two { display: flex; gap: 2px; background: none; }
  .meter.two .side { background: var(--blue); height: 100%; }
  .meter.two .mid { background: var(--muted); height: 100%; opacity: 0.5; }
  .mit { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .mit li { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; align-items: center; }
  .mit .meter { grid-column: 1 / -1; height: 3px; }
  .mit small { grid-column: 1 / -1; color: var(--soft); line-height: 1.4; }
  .mit .kind { font-size: 9px; letter-spacing: 0.1em; color: var(--yellow); border: 1px solid currentColor; padding: 0 4px; }
  .mit .kind.bur { color: var(--orange); }
  .warn { color: var(--orange); margin: 8px 0; }
</style>
