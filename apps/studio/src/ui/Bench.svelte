<script lang="ts">
  // BENCH: the module workbench. What the last test, profile or analysis of a module found (the agent's or the
  // musician's), its versions, and its source (written modules: edit and APPLY makes a new version).
  import type { Store } from '../state.svelte.ts';
  import { WORKBENCH_TOOLS } from '../agent/tools-workbench.ts';
  import { isLocalKind, loadLocalModule, moduleSource } from '../modules.ts';
  import { BUDGET_MS } from '../bench/profile.ts';
  import type { Check, Status } from '../bench/suite.ts';

  let { store }: { store: Store } = $props();
  let tab = $state<'report' | 'source'>('report');
  let busy = $state('');
  let error = $state('');
  let code = $state('');
  let loadedFor = $state('');
  let dirty = $state(false);

  const b = $derived(store.bench);
  const sel = $derived(store.selectedDevice);
  /** What the buttons act on: the selected module, or the one on the bench when nothing is selected. */
  const kind = $derived(sel?.kind ?? b?.kind ?? null);
  const title = $derived(b && b.kind === kind ? b.title : sel ? (store.hello(sel)?.name ?? sel.kind) : (b?.title ?? ''));
  const shown = $derived(b && (b.kind === kind || !sel) ? b : null);
  const local = $derived(!!kind && isLocalKind(kind));

  const tool = (name: string) => WORKBENCH_TOOLS.find((t) => t.name === name)!;
  async function act(name: 'test_module' | 'profile_module' | 'analyse_module', label: string) {
    if (!kind) return;
    busy = label; error = '';
    try { await tool(name).run(store, { module: kind }); } catch (e) { error = e instanceof Error ? e.message : String(e); }
    busy = '';
  }
  /** A/B the version before this one against this one, at matched loudness. */
  async function compare() {
    if (!kind || !shown?.version || shown.version < 2) return;
    busy = 'comparing'; error = '';
    try { await tool('compare_modules').run(store, { module: kind, version: shown.version - 1, version_b: shown.version }); } catch (e) { error = e instanceof Error ? e.message : String(e); }
    busy = '';
  }
  async function apply(fork = false) {
    if (!kind || (!dirty && !fork)) return;
    busy = fork ? 'forking' : 'applying'; error = '';
    try {
      const r = await store.transact(writer => tool('patch_module').run(writer, { module: kind, ...(dirty || !fork ? { code } : {}), ...(fork ? {} : { note: 'edited by hand in BENCH' }), ...(fork ? { fork: true, name: `${title.slice(0, 19)} FORK` } : {}) }), { actor: 'you', atomic: true }) as { ok: boolean; reason?: string };
      if (!r.ok) error = r.reason ?? 'refused';
      else { dirty = false; tab = 'report'; }
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    busy = '';
  }
  $effect(() => {
    const k = kind;
    if (tab !== 'source' || !k || !isLocalKind(k) || (loadedFor === k && !dirty) || dirty) return;
    void loadLocalModule(k).then((m) => { code = (m && moduleSource(m)) ?? ''; loadedFor = k; });
  });

  const COLOR: Record<Status, string> = { pass: 'var(--green)', warn: 'var(--yellow)', fail: 'var(--orange)', info: 'var(--blue)' };
  const before = (c: Check): Status | null => shown?.before?.checks.find((x) => x.id === c.id)?.status ?? null;

  /** An SVG path over 20 Hz–20 kHz (log) and [lo, hi] dB, in a 300×100 box. */
  function path(hz: readonly number[], db: readonly number[], lo: number, hi: number): string {
    const X = (f: number) => (Math.log(Math.max(20, f) / 20) / Math.log(1000)) * 300;
    const Y = (d: number) => 100 * (1 - (Math.max(lo, Math.min(hi, d)) - lo) / (hi - lo));
    return hz.map((f, i) => `${i ? 'L' : 'M'}${X(f).toFixed(1)},${Y(db[i]!).toFixed(1)}`).join(' ');
  }
  const gridX = [100, 1000, 10000].map((f) => (Math.log(f / 20) / Math.log(1000)) * 300);
  const pct = (ms: number) => Math.min(100, (ms / BUDGET_MS) * 100);
  const when = (t?: number) => (t ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
</script>

<div class="bench" data-bench>
  <div class="bar">
    <span class="t">{title ? title.toUpperCase() : 'NO MODULE SELECTED'}</span>
    {#if shown?.version}<span class="v" data-bench-version>v{shown.version}{shown.versions.length > 1 ? ` of ${shown.versions.length}` : ''}</span>{/if}
    {#if shown}<span class="m">{shown.role}</span>{/if}
    <span class="tabs">
      <button class:on={tab === 'report'} onclick={() => (tab = 'report')}>REPORT</button>
      <button class:on={tab === 'source'} disabled={!local} onclick={() => (tab = 'source')} data-bench-source title={local ? '' : 'only modules written here keep their source'}>SOURCE</button>
    </span>
  </div>
  <div class="acts">
    <button disabled={!kind || !!busy} onclick={() => act('test_module', 'testing')} data-bench-test>{busy === 'testing' ? 'TESTING…' : 'TEST'}</button>
    <button disabled={!kind || !!busy} onclick={() => act('profile_module', 'profiling')}>{busy === 'profiling' ? 'PROFILING…' : 'PROFILE'}</button>
    <button disabled={!kind || !!busy} onclick={() => act('analyse_module', 'analysing')}>{busy === 'analysing' ? 'ANALYSING…' : 'ANALYSE'}</button>
    <button disabled={!kind || !!busy || !shown?.version || shown.version < 2} onclick={compare} data-bench-compare-btn title="A/B the version before against this one at matched loudness">{busy === 'comparing' ? 'COMPARING…' : 'A/B PREV'}</button>
    {#if shown?.running && !busy}<span class="m run">{shown.running}…</span>{/if}
  </div>
  {#if error || shown?.error}<p class="err">{error || shown?.error}</p>{/if}

  {#if tab === 'source'}
    <textarea class="src" spellcheck="false" bind:value={code} oninput={() => (dirty = true)} data-bench-code></textarea>
    <div class="acts">
      <button disabled={!dirty || !!busy} onclick={() => apply()} data-bench-apply>{busy === 'applying' ? 'CHECKING…' : 'APPLY'}</button>
      <button disabled={!code || !!busy} onclick={() => apply(true)} data-bench-fork title="keep this code as a new module of its own, leaving this one as it is">{busy === 'forking' ? 'FORKING…' : 'FORK'}</button>
      {#if dirty}<button onclick={() => { dirty = false; loadedFor = ''; }}>REVERT</button>{/if}
      <span class="m">a new version replaces this one on every track; ⌘Z undoes it</span>
    </div>
  {:else if !shown}
    <p class="hint">Select a module and press TEST, or ask the agent to test, profile or patch one. Tests run in quarantine, never on a track.</p>
  {:else}
    {#if shown.patch}
      <div class="patch" data-bench-patch>
        <b>v{shown.version}</b> from v{shown.patch.fromVersion ?? '?'} · <span class="add">+{shown.patch.added}</span> <span class="del">−{shown.patch.removed}</span> lines · on {shown.patch.swapped} {shown.patch.swapped === 1 ? 'slot' : 'slots'}{#if shown.patch.note}<em> · {shown.patch.note}</em>{/if}
      </div>
    {/if}
    {#if shown.test}
      {@const r = shown.test}
      <div class="verdict" style:--c={COLOR[r.verdict]} data-bench-verdict={r.verdict}>
        <b>{r.verdict.toUpperCase()}</b><span>{r.summary}</span><small>{r.rendered_s}s rendered · {r.took_ms} ms</small>
      </div>
      <ul class="checks">
        {#each r.checks as c (c.id)}
          {@const was = before(c)}
          <li data-check={c.id} data-status={c.status}>
            <i style:background={COLOR[c.status]}></i>
            <span class="id">{c.id.toUpperCase()}</span>
            <span class="val">{c.value}</span>
            {#if was && was !== c.status}<span class="was" style:color={COLOR[was]}>was {was}</span>{/if}
            <p>{c.detail}</p>
            {#if c.hint && c.status !== 'pass'}<p class="fix">↳ {c.hint}</p>{/if}
          </li>
        {/each}
      </ul>
      {#if r.response}
        <h4>FREQUENCY RESPONSE <small>noise in · −48..+24 dB</small></h4>
        <svg viewBox="0 0 300 100" preserveAspectRatio="none" class="plot">
          {#each gridX as x}<line x1={x} x2={x} y1="0" y2="100" class="g" />{/each}
          <line x1="0" x2="300" y1={100 * (24 / 72)} y2={100 * (24 / 72)} class="z" />
          <path d={path(r.response.hz, r.response.db, -48, 24)} class="c" />
        </svg>
      {:else if r.spectrum}
        <h4>SPECTRUM <small>{r.module.role === 'instrument' ? 'C4' : '1 kHz in'} · −120..0 dBFS</small></h4>
        <svg viewBox="0 0 300 100" preserveAspectRatio="none" class="plot">
          {#each gridX as x}<line x1={x} x2={x} y1="0" y2="100" class="g" />{/each}
          <path d={path(r.spectrum.hz, r.spectrum.db, -120, 0)} class="c" />
        </svg>
      {/if}
      {#if r.aliasing?.length}
        <h4>ALIASING <small>energy off the harmonic series</small></h4>
        <ul class="rows">
          {#each r.aliasing as a (a.at)}<li><span>{a.at}</span><span class="meter"><span style:width="{Math.max(0, Math.min(100, ((a.db + 100) / 100) * 100))}%" style:background={a.db > -30 ? 'var(--orange)' : a.db > -45 ? 'var(--yellow)' : 'var(--green)'}></span></span><b>{a.db <= -200 ? '—' : `${a.db} dB`}</b></li>{/each}
        </ul>
      {/if}
      {#if r.cpu.ms_per_block !== null}
        <h4>CPU <small>ms per 512-frame block · budget {BUDGET_MS} ms</small></h4>
        <ul class="rows">
          {#each Object.entries(r.cpu.scenarios) as [name, ms] (name)}<li><span>{name}</span><span class="meter"><span style:width="{pct(ms ?? 0)}%" style:background={(ms ?? 0) > BUDGET_MS ? 'var(--orange)' : (ms ?? 0) > BUDGET_MS / 2 ? 'var(--yellow)' : 'var(--blue)'}></span></span><b>{ms}</b></li>{/each}
        </ul>
      {/if}
    {/if}
    {#if shown.profile}
      {@const p = shown.profile}
      <h4>PROFILE <small>median ms per 512-frame block · bar p10–p90 · budget {BUDGET_MS} ms · {p.method?.reps ?? 1} runs after {p.method?.warmup_runs ?? 0} warm-up{p.per_voice ? ` · per voice ${p.per_voice.significant ? `${p.per_voice.ms} ms` : 'not measurable'} (${p.per_voice.ci95[0]}…${p.per_voice.ci95[1]})` : ''}</small></h4>
      <ul class="rows" data-bench-profile>
        {#each p.rows as row (row.scenario)}<li title="median {row.ms_per_block} ms · p10 {row.p10 ?? row.ms_per_block} · p90 {row.p90 ?? row.ms_per_block} · 95% interval {row.ci95?.[0] ?? row.ms_per_block}…{row.ci95?.[1] ?? row.ms_per_block} · {row.runs ?? 1} runs"><span>{row.scenario}</span><span class="meter"><span style:width="{pct(row.ms_per_block)}%" style:background={row.ms_per_block > BUDGET_MS ? 'var(--orange)' : 'var(--blue)'}></span>{#if row.p10 !== undefined}<i class="spread" style:left="{pct(row.p10)}%" style:width="{Math.max(0.5, pct(row.p90) - pct(row.p10))}%"></i>{/if}</span><b>{row.ms_per_block}<small>{row.ci95 ? ` ±${Math.round(((row.ci95[1] - row.ci95[0]) / 2) * 1000) / 1000}` : ''}</small></b></li>{/each}
        {#each p.params as q (q.param + q.at)}<li><span>{q.param} at {q.at}</span><span class="meter"><span style:width="{pct(q.ms_per_block)}%"></span></span><b>{q.change_pct > 0 ? '+' : ''}{q.change_pct}%</b></li>{/each}
      </ul>
      <ul class="obs">{#each p.findings as f (f)}<li>{f}</li>{/each}</ul>
    {/if}
    {#if shown.analysis}
      {@const a = shown.analysis}
      <h4>ANALYSIS <small>{a.scenario}</small></h4>
      <div class="big">
        <div><b>{a.level.peak_dbfs}</b><i>PEAK dBFS</i></div>
        <div><b>{a.level.rms_dbfs}</b><i>RMS dBFS</i></div>
        <div><b>{a.harmonics ? a.harmonics.thd_pct : '—'}</b><i>THD %</i></div>
        <div><b>{a.pitch ? `${a.pitch.cents > 0 ? '+' : ''}${a.pitch.cents}` : '—'}</b><i>CENTS</i></div>
        <div><b>{a.envelope?.attack_ms ?? a.latency_frames ?? '—'}</b><i>{a.envelope ? 'ATTACK ms' : 'LATENCY fr'}</i></div>
        <div><b>{a.envelope?.release_ms ?? a.decay_ms ?? '—'}</b><i>{a.envelope ? 'RELEASE ms' : 'DECAY ms'}</i></div>
      </div>
      <svg viewBox="0 0 300 100" preserveAspectRatio="none" class="plot">
        {#each gridX as x}<line x1={x} x2={x} y1="0" y2="100" class="g" />{/each}
        <path d={path(a.curves.spectrum.hz, a.curves.spectrum.db, -120, 0)} class="c" />
      </svg>
      <svg viewBox="0 0 480 60" preserveAspectRatio="none" class="plot wave">
        <line x1="0" x2="480" y1="30" y2="30" class="g" />
        {#each a.curves.wave.max as hi, i}<line x1={i} x2={i} y1={30 - hi * 25} y2={30 - a.curves.wave.min[i]! * 25} class="w" />{/each}
      </svg>
    {/if}
    {#if shown.compare}
      {@const c = shown.compare}
      <h4>A/B <small>matched loudness · {c.scenario}</small></h4>
      <p class="ab" data-bench-compare><b>A</b> {c.a.name} <b>B</b> {c.b.name} · B {c.matched_gain_db > 0 ? '+' : ''}{c.matched_gain_db} dB to match · null {c.null_db} dB</p>
      <ul class="tone">
        {#each c.tone_db as t (t.band)}<li><span>{t.band}</span><span class="bar2"><span class="mid"></span><span class="fill" style:left="{t.db < 0 ? 50 + Math.max(-12, t.db) / 24 * 100 : 50}%" style:width="{Math.min(12, Math.abs(t.db)) / 24 * 100}%" style:background={t.db < 0 ? 'var(--orange)' : 'var(--green)'}></span></span><b>{t.db > 0 ? '+' : ''}{t.db}</b></li>{/each}
      </ul>
      <div class="big">
        <div><b>{c.a.crest_db} → {c.b.crest_db}</b><i>CREST dB</i></div>
        <div><b>{c.a.width} → {c.b.width}</b><i>WIDTH S/M</i></div>
        <div><b>{c.a.peak_dbfs} → {c.b.peak_dbfs}</b><i>PEAK dBFS</i></div>
      </div>
      <p class="hint">{c.verdict}</p>
      {#if c.regression}
        <h4>REGRESSION <small>{c.regression.kept ? 'B keeps A within tolerance' : 'B changed something it should keep'}</small></h4>
        <ul class="rows reg" data-bench-regression>
          {#each c.regression.checks as k (k.aspect)}<li><span>{k.aspect}</span><span class="pill" class:ok={k.kept === true} class:bad={k.kept === false}>{k.kept === true ? 'KEPT' : k.kept === false ? 'CHANGED' : '—'}</span><b>{k.change}<small> / {k.tolerance}</small></b></li>{/each}
        </ul>
      {/if}
    {/if}
    {#if shown.versions.length > 1}
      <h4>VERSIONS</h4>
      <ul class="vers">{#each shown.versions as v (v.module)}<li class:cur={v.module === shown.kind}><b>v{v.version}</b><span>{v.note ?? (v.version === 1 ? 'as written' : '')}</span><small>{when(v.at)}</small></li>{/each}</ul>
    {/if}
  {/if}
</div>

<style>
  .bench { padding: 10px 12px; overflow: auto; height: 100%; box-sizing: border-box; font: 11px var(--mono); color: var(--text); display: flex; flex-direction: column; }
  .bench > :global(*) { flex-shrink: 0; }
  .bar { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; white-space: nowrap; }
  .t { font: 700 12px var(--sans); letter-spacing: 0.06em; }
  .v { color: var(--blue); font-weight: 600; }
  .m { color: var(--muted); font-size: 10px; }
  .tabs { margin-left: auto; display: flex; gap: 2px; }
  button { font: 600 10px var(--mono); background: var(--card); color: var(--soft); border: 1px solid var(--line2); border-radius: 3px; padding: 4px 9px; cursor: pointer; letter-spacing: 0.06em; }
  button:disabled { opacity: 0.4; cursor: default; }
  .tabs button.on { background: var(--line2); color: var(--text); }
  .acts { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; }
  .acts button:first-child { background: var(--blue); color: #0A0A0C; border-color: var(--blue); }
  .run { color: var(--blue); }
  .err { color: var(--orange); margin: 0 0 8px; }
  .hint { color: var(--muted); line-height: 1.5; }
  .patch { background: var(--card); border: 1px solid var(--line); border-radius: 4px; padding: 6px 8px; margin-bottom: 8px; color: var(--soft); }
  .patch b { color: var(--blue); }
  .patch .add { color: var(--green); } .patch .del { color: var(--orange); }
  .patch em { font-style: normal; color: var(--muted); }
  .verdict { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; align-items: center; border: 1px solid var(--c); border-radius: 4px; padding: 7px 9px; margin-bottom: 8px; }
  .verdict b { color: var(--c); font: 700 18px var(--sans); grid-row: span 2; }
  .verdict small { color: var(--muted); font-size: 9px; }
  .checks { list-style: none; margin: 0; padding: 0; }
  .checks li { display: grid; grid-template-columns: 8px 86px 1fr auto; gap: 2px 8px; align-items: baseline; padding: 5px 0; border-bottom: 1px solid var(--line); }
  .checks i { width: 8px; height: 8px; border-radius: 50%; align-self: center; }
  .checks .id { font-weight: 700; letter-spacing: 0.08em; font-size: 10px; }
  .checks .val { font-weight: 600; }
  .checks .was { font-size: 9px; text-transform: uppercase; letter-spacing: 0.08em; }
  .checks p { grid-column: 2 / -1; margin: 0; color: var(--soft); font-size: 10px; line-height: 1.4; }
  .checks .fix { color: var(--muted); }
  h4 { margin: 12px 0 6px; font-size: 9px; letter-spacing: 0.14em; color: var(--muted); font-weight: 600; }
  h4 small { letter-spacing: 0.04em; font-weight: 400; margin-left: 6px; }
  .plot { width: 100%; height: 96px; background: var(--cell); border-radius: 3px; display: block; }
  .plot.wave { height: 56px; margin-top: 4px; }
  .plot .g { stroke: var(--line2); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .plot .z { stroke: var(--muted); stroke-width: 1; vector-effect: non-scaling-stroke; opacity: 0.6; }
  .plot .c { fill: none; stroke: var(--green); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
  .plot .w { stroke: var(--orange); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .rows { list-style: none; padding: 0; margin: 0; }
  .rows li { display: grid; grid-template-columns: 130px 1fr 64px; gap: 6px; align-items: center; padding: 2px 0; }
  .rows li span:first-child { color: var(--soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meter { background: var(--cell); height: 6px; border-radius: 3px; overflow: hidden; }
  .meter span { display: block; height: 100%; background: var(--blue); }
  .rows b { text-align: right; font-weight: 500; white-space: nowrap; }
  .obs { margin: 6px 0 0; padding-left: 14px; color: var(--soft); line-height: 1.5; }
  .big { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 6px; }
  .big div { background: var(--card); border: 1px solid var(--line); border-radius: 4px; padding: 5px 8px; }
  .big b { display: block; font-size: 15px; }
  .big i { font-style: normal; color: var(--muted); font-size: 9px; letter-spacing: 0.1em; }
  .vers { list-style: none; padding: 0; margin: 0; }
  .vers li { display: grid; grid-template-columns: 34px 1fr auto; gap: 6px; padding: 2px 0; color: var(--muted); }
  .vers li.cur { color: var(--text); }
  .vers b { color: var(--blue); }
  .src { flex: 1; min-height: 240px; width: 100%; box-sizing: border-box; background: var(--cell); color: var(--text); border: 1px solid var(--line2); border-radius: 4px; font: 11px/1.5 var(--mono); padding: 8px; resize: none; tab-size: 2; margin-bottom: 8px; }
  .ab { color: var(--soft); margin: 0 0 6px; } .ab b { color: var(--blue); }
  .tone { list-style: none; padding: 0; margin: 0 0 6px; }
  .tone li { display: grid; grid-template-columns: 70px 1fr 48px; gap: 6px; align-items: center; padding: 2px 0; }
  .tone li span:first-child { color: var(--soft); }
  .tone b { text-align: right; font-weight: 500; }
  .bar2 { position: relative; background: var(--cell); height: 8px; border-radius: 3px; overflow: hidden; }
  .bar2 .mid { position: absolute; left: 50%; top: 0; bottom: 0; width: 1px; background: var(--muted); }
  .bar2 .fill { position: absolute; top: 0; bottom: 0; }
  .meter { position: relative; }
  .meter .spread { position: absolute; top: 50%; height: 2px; margin-top: -1px; background: var(--text); opacity: 0.7; }
  b small { font-weight: 400; opacity: 0.6; }
  .reg .pill { font-size: 10px; letter-spacing: 0.08em; padding: 1px 6px; border: 1px solid var(--line); color: var(--muted); justify-self: start; }
  .reg .pill.ok { color: var(--green); border-color: var(--green); }
  .reg .pill.bad { color: var(--orange); border-color: var(--orange); }
</style>
