<script lang="ts">
  /**
   * EXPORT (⌘E): the files an export will write and its options, then the same files while they render. Hiding the
   * window leaves the export running (see export-job.svelte.ts); the header and the status bar bring it back.
   */
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { RETURN_A } from '@wubl/engine';
  import { fileList, loopRange, plan, seconds, stemTracks, TAILS, wavBytes, type ExportAs, type ExportWhat } from '../export.ts';
  import { exportJobs } from '../export-job.svelte.ts';
  import { clock } from '../audio/render-watch.ts';
  import { liveControl } from './live-control.ts';

  let { store }: { store: Store } = $props();

  $effect(() => { untrack(() => store.overlay++); return () => untrack(() => store.overlay--); });

  const job = $derived(exportJobs.job);
  const running = $derived(exportJobs.active);
  const canRetry = $derived(exportJobs.matchesScope(store, job));

  let what = $state<ExportWhat>('song');
  let as = $state<ExportAs>('mix');
  let tail = $state<number>(2);
  const eligible = $derived(stemTracks(store));
  let skipped = $state<Set<number>>(new Set());
  const hasLoop = $derived(!!loopRange(store));
  const stems = $derived(as !== 'mix');
  const picked = $derived(eligible.filter((t) => !skipped.has(t)));
  const toggle = (t: number) => { const s = new Set(skipped); if (!s.delete(t)) s.add(t); skipped = s; };

  const options = $derived({ what, as, tail, tracks: picked });
  const files = $derived(fileList(store, options));
  const nameOf = $derived(new Map(files.map((f) => [f.track ?? -1, f.name])));
  const todo = $derived(plan(store, what));
  const length = $derived(typeof todo === 'string' ? 0 : seconds(store, todo, tail));
  const startBar = $derived(what === 'loop' ? Math.floor(store.meter.bar(loopRange(store)?.startTick ?? 0)) : 1);
  /** Why EXPORT can't go, in a few words. */
  const blocked = $derived(typeof todo === 'string' ? todo : store.take ? 'stop the take first' : stems && !picked.length ? 'tick at least one track' : '');

  const mb = (n: number) => `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;

  let now = $state(Date.now());
  $effect(() => { if (!running) return; now = Date.now(); const t = setInterval(() => (now = Date.now()), 500); return () => clearInterval(t); });
  const elapsed = $derived(job ? Math.max(0, (job.endedAt ?? now) - job.startedAt) / 1000 : 0);
  const held = $derived(job?.waiting ?? null);
  const lacking = $derived(job?.stage === 'done' ? job.missing ?? [] : []);
  const left = $derived(job?.stage === 'rendering' && !held && elapsed > 2 && job.progress > 0.03 ? (elapsed / job.progress) * (1 - job.progress) : null);
  const pct = $derived(Math.round((job?.progress ?? 0) * 100));
  const TITLE = { rendering: 'Exporting', encoding: 'Encoding', saving: 'Exporting', done: 'Exported', cancelled: 'Stopped exporting', failed: 'Couldn’t export' } as const;
  const FILE_STATE = { rendering: 'RENDERING', encoding: 'ENCODING', saving: 'WAITING', done: 'SAVED', cancelled: 'NOT SAVED', failed: 'NOT SAVED' } as const;

  const go = () => { if (!blocked) void exportJobs.start(store, options); };
  let box = $state<HTMLDivElement>();
  // The button that was pressed goes with its step: keep the keys in the window.
  $effect(() => { void job?.stage; box?.focus(); });
  function onkey(e: KeyboardEvent) {
    e.stopPropagation();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') { e.preventDefault(); if (!e.repeat) exportJobs.hide(); return; }
    if (e.key === 'Escape') { e.preventDefault(); exportJobs.hide(); }
    else if (e.key === 'Enter' && !job && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); go(); }
  }
</script>

<div class="scrim" role="presentation" onpointerdown={() => exportJobs.hide()}></div>
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="export" class:wide={!job} role="dialog" aria-label="Export" tabindex="-1" bind:this={box} onkeydown={onkey} data-export-stage={job?.stage ?? 'options'}>
  {#if job}
    <div class="hd">
      <b class="title">{TITLE[job.stage]} {job.title}</b>
      {#if lacking.length}<span class="c warn">INCOMPLETE</span>{:else if job.stage === 'done'}<span class="c ok">{job.saved} SAVED</span>{:else if job.stage === 'failed'}<span class="c bad">FAILED</span>{:else if held}<span class="c warn">WAITING</span>{:else if running}<span class="c">{pct}%</span>{/if}
      <span class="aside">{job.stopping ? 'CANCELLING…' : job.stage === 'saving' ? `SAVING ${job.saved} OF ${job.files.length}` : left !== null ? `ABOUT ${clock(left)} LEFT` : clock(elapsed)}</span>
    </div>
    <div class="meter" role="progressbar" aria-label="Export" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct}><i class:warn={!!held || lacking.length > 0} class:ok={job.stage === 'done' && !lacking.length} class:bad={job.stage === 'failed'} style:width={`${pct}%`}></i></div>
    <div class="list">
      {#each job.files as f, i (f.name)}
        <div class="file" data-export-file={f.name}>
          <span class="fn">{f.name}</span>
          <span class="dim">{f.bytes ? mb(f.bytes) : ''}</span>
          <span class="st" class:ok={i < job.saved}>{i < job.saved ? 'SAVED' : FILE_STATE[job.stage]}</span>
        </div>
      {/each}
    </div>
    {#if job.error}<div class="why" role="alert">{job.error}</div>
    {:else if held && !job.stopping}<div class="why warn" role="status" data-export-waiting title="Nothing is lost: the render holds where it is, with every module as it was, and the file comes out the same as without the wait.">{held.module ? `${held.module.name} on ${held.module.where}` : 'A module'} stopped answering at {clock(held.at_seconds)} of {clock(held.of_seconds)} · continues by itself when it answers</div>
    {:else if lacking.length}<div class="why warn" role="alert" data-export-missing title={lacking.join('\n')}>No sound from {lacking[0]}{lacking.length > 1 ? ` and ${lacking.length - 1} more` : ''}: {lacking.length > 1 ? 'they' : 'it'} could not run</div>{/if}
    <div class="acts">
      {#if running}
        <button class="light" onclick={() => exportJobs.hide()} data-export-hide>HIDE · KEEPS GOING</button>
        <button class="btn" disabled={job.stopping} onclick={() => exportJobs.cancel()} data-export-cancel>CANCEL EXPORT</button>
        {#if held && canRetry}<button class="btn" disabled={job.stopping} title="Restart that module and render again from the beginning" onclick={() => void exportJobs.retry(store)} data-export-retry>START OVER</button>{/if}
        <span class="dim note" title="The file keeps the song as it was when the export started.">
          {store.liveRender ? 'You can keep editing · playback waits for the mix' : 'You can play and edit'}
        </span>
      {:else}
        {#if canRetry && (job.stage === 'failed' || lacking.length)}<button class="light" {...liveControl(store)} onclick={() => void exportJobs.retry(store)} data-export-retry>RETRY</button>{/if}
        {#if canRetry && job.failedModuleId}<button class="btn" {...liveControl(store, "The file will lack that module's sound")} onclick={() => void exportJobs.retry(store, true)} data-export-without>EXPORT WITHOUT IT</button>{/if}
        <button class={job.stage === 'failed' || lacking.length ? 'btn' : 'light'} onclick={() => exportJobs.hide()} data-export-close>CLOSE</button>
        <button class="btn" {...liveControl(store)} onclick={() => exportJobs.again()} data-export-again>{job.stage === 'failed' ? 'OPTIONS' : 'EXPORT ANOTHER'}</button>
      {/if}
    </div>
  {:else}
    <div class="left">
      <div class="hd"><b class="title">Export {store.project.name || 'untitled'}</b><span class="aside">{files.length} {files.length === 1 ? 'FILE' : 'FILES'}</span></div>
      <div class="tracks">
        {#if as !== 'stems'}
          <div class="tr"><span class="ck on lock">✓</span><span class="sw" style:background="var(--orange)"></span><b class="nm">Mix</b><span class="fn">{nameOf.get(-1)}</span></div>
        {/if}
        {#if stems}
          {#each store.project.tracks as tr, i (tr.id)}
            {@render row(i, tr.name, tr.color, eligible.includes(i))}
          {/each}
          {#each eligible.filter((t) => t >= RETURN_A) as ring (ring)}
            {@const b = store.returnBus(ring - RETURN_A)}
            {@render row(ring, `RETURN ${b.name}`, b.color, true)}
          {/each}
        {/if}
      </div>
    </div>
    <div class="right">
      <span class="lb">What</span>
      <span class="seg">
        {#each [['song', 'SONG'], ['scene', 'SCENE'], ['loop', 'LOOP']] as [v, l] (v)}
          <button class:on={what === v} aria-pressed={what === v} disabled={v === 'loop' && !hasLoop} title={v === 'loop' && !hasLoop ? 'draw the loop brace on the timeline first' : ''} onclick={() => (what = v as ExportWhat)}>{l}</button>
        {/each}
      </span>
      <span class="lb">As</span>
      <span class="seg">
        {#each [['mix', 'MIX'], ['stems', 'STEMS'], ['mix+stems', 'MIX + STEMS']] as [v, l] (v)}
          <button class:on={as === v} aria-pressed={as === v} onclick={() => (as = v as ExportAs)}>{l}</button>
        {/each}
      </span>
      <span class="lb">Tail</span>
      <span class="seg">
        {#each TAILS as s (s)}<button class:on={tail === s} aria-pressed={tail === s} onclick={() => (tail = s)}>{s}s</button>{/each}
      </span>
      <div class="sum">
        <span>Length</span><b>{length ? clock(length) : '–'}</b>
        <span>Starts at</span><b>bar {startBar}</b>
        <span>Format</span><b>WAV · 16-bit stereo</b>
        <span>Size</span><b>{length && files.length ? mb(wavBytes(length) * files.length) : '–'}</b>
      </div>
      <div class="acts2">
        {#if blocked}<span class="dim" data-export-blocked>{blocked}</span>{/if}
        <button class="go" {...liveControl(store)} disabled={!!blocked} onclick={go} data-export-go>EXPORT {files.length === 1 ? '1 FILE' : `${files.length} FILES`}</button>
        <button class="btn" onclick={() => exportJobs.hide()}>CLOSE</button>
      </div>
    </div>
  {/if}
</div>

{#snippet row(t: number, name: string, color: string, can: boolean)}
  {@const on = can && !skipped.has(t)}
  <button class="tr" class:off={!on} disabled={!can} role="checkbox" aria-checked={on} onclick={() => toggle(t)} data-stem={name}>
    <span class="ck" class:on>{on ? '✓' : ''}</span>
    <span class="sw" style:background={color}></span>
    <b class="nm">{name}</b>
    <span class="fn">{can ? (on ? nameOf.get(t) : 'skip') : 'no instrument'}</span>
  </button>
{/snippet}

<style>
  .scrim { position: fixed; inset: 0; z-index: 44; background: rgba(0, 0, 0, 0.45); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
  /* A big song has more tracks than the window has room for: only the file list scrolls, so the buttons stay on screen. */
  .export { position: fixed; z-index: 45; left: 24px; right: 24px; top: 44px; max-width: 720px; max-height: calc(100vh - 78px); margin: 0 auto; display: flex; flex-direction: column;
    background: var(--panel); border: 1px solid var(--line2); border-radius: 4px; outline: none; font-family: var(--mono); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6); }
  .export.wide { max-width: 960px; display: grid; grid-template-columns: minmax(0, 1fr) 320px; grid-template-rows: minmax(0, 1fr); }
  .left { display: flex; flex-direction: column; min-width: 0; min-height: 0; border-right: 1px solid var(--line); }
  .hd { flex: none; display: flex; align-items: center; gap: 14px; padding: 14px 16px; border-bottom: 1px solid var(--line); }
  .title { font: 700 18px var(--sans); color: var(--text); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .c { font-size: 11px; font-weight: 800; color: #7da0ff; }
  .c.ok { color: var(--green); }
  .c.bad { color: var(--pink); }
  .c.warn { color: var(--yellow); }
  .aside { margin-left: auto; font-size: 10px; color: var(--muted); white-space: nowrap; }
  .dim { font-size: 10px; color: var(--muted); }
  .meter { flex: none; height: 4px; background: var(--line); }
  .meter i { display: block; height: 100%; background: var(--blue); }
  .meter i.ok { background: var(--green); }
  .meter i.bad { background: var(--pink); }
  .meter i.warn { background: var(--yellow); }
  .list, .tracks { flex: 0 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  .file { display: grid; grid-template-columns: minmax(0, 1fr) 70px 80px; gap: 10px; align-items: center; min-height: 34px; padding: 0 16px; border-bottom: 1px solid #17171c; }
  .fn { font-size: 11px; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .file .dim, .st { text-align: right; }
  .st { font-size: 9px; font-weight: 800; letter-spacing: 0.06em; color: var(--muted); }
  .st.ok { color: var(--green); }
  .tr { display: grid; grid-template-columns: 16px 8px minmax(90px, 160px) minmax(0, 1fr); gap: 10px; align-items: center; width: 100%; min-height: 34px; padding: 0 16px; border: 0; border-bottom: 1px solid #17171c; background: none; color: var(--text); text-align: left; }
  button.tr { cursor: pointer; }
  .tr:disabled { cursor: default; }
  .tr.off .nm, .tr.off .sw { opacity: 0.45; }
  .tr .fn { color: var(--muted); font-size: 10px; text-align: right; }
  .nm { font: 700 13px var(--sans); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sw { width: 8px; height: 8px; border-radius: 1px; }
  .ck { width: 16px; height: 16px; box-sizing: border-box; border-radius: 2px; border: 1px solid #4a4a55; color: var(--ground); font: 800 11px var(--mono); display: grid; place-items: center; }
  .ck.on { background: var(--text); border-color: var(--text); }
  .ck.lock { background: #6e6e7a; border-color: #6e6e7a; }
  .tr:disabled .ck { visibility: hidden; }
  .right { display: flex; flex-direction: column; gap: 10px; padding: 16px 18px; min-height: 0; overflow: auto; }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; }
  .seg { display: flex; flex: none; border: 1px solid var(--line2); border-radius: 3px; overflow: hidden; margin-bottom: 4px; }
  .seg button { flex: 1 1 auto; height: 28px; padding: 0 8px; border: 0; background: none; color: var(--muted); font: 700 10px var(--mono); cursor: pointer; white-space: nowrap; }
  .seg button + button { border-left: 1px solid var(--line2); }
  .seg button.on { background: var(--text); color: var(--ground); }
  .seg button:disabled { opacity: 0.4; cursor: default; }
  .sum { display: grid; grid-template-columns: auto 1fr; gap: 8px 12px; padding: 12px; background: var(--cell); border-radius: 3px; font-size: 11px; color: var(--muted); }
  .sum b { color: var(--text); text-align: right; }
  .acts2 { margin-top: auto; padding-top: 6px; display: flex; flex-direction: column; gap: 8px; }
  .acts { flex: none; display: flex; align-items: center; gap: 8px; padding: 14px 16px; }
  .note { margin-left: auto; }
  .go, .light, .btn { height: 36px; padding: 0 16px; border-radius: 3px; font: 800 11px var(--mono); cursor: pointer; }
  .go { height: 40px; border: 0; background: var(--orange); color: var(--ground); font-size: 12px; }
  .light { border: 0; background: var(--text); color: var(--ground); }
  .btn { border: 1px solid var(--line2); background: none; color: var(--text); }
  .go:disabled, .btn:disabled { opacity: 0.4; cursor: default; }
  .why { margin: 12px 16px 0; padding: 10px 12px; background: var(--card); border-left: 2px solid var(--pink); border-radius: 2px; font: 12px/1.45 var(--sans); color: var(--text); }
  .why.warn { border-left-color: var(--yellow); }
</style>
