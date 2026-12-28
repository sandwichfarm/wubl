<script lang="ts">
  import { tick } from 'svelte';
  import { chainName } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';
  let { store }: { store: Store } = $props();
  let open = $state(false);
  let freezing = $state(false);
  let trigger: HTMLButtonElement, dismiss: HTMLButtonElement;
  let pinned = $state<string | undefined>();
  const report = $derived(store.performance);
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const ms = (x: number) => `${x.toFixed(1)} ms`;
  const active = $derived(store.audioRunning && report?.active);
  const estimate = $derived(active && report?.calibration === 'ready');
  const measured = $derived(active && report && report.replyP99 > 0);
  const candidate = $derived(active && report ? report.tracks.find(({ track }) =>
    (!pinned || store.project.tracks[track]?.id === pinned) && !store.freezeBlocker(track)) : undefined);
  // A new reading while the pointer is over Freeze must never change which track gets rendered.
  function pin() { pinned = candidate && store.project.tracks[candidate.track]?.id; }
  function release() { pinned = undefined; }
  function close() { open = false; release(); trigger?.focus(); }
  async function toggle() {
    if (open) { close(); return; }
    open = true;
    await tick();
    dismiss?.focus();
  }
  function quality(on: boolean) { store.studio.setAdaptiveQuality(on); store.performance = store.studio.performanceReport; }
  function calibrate() { store.studio.recalibrate(); store.performance = store.studio.performanceReport; }
  async function freeze() {
    if (!candidate || freezing) return;
    freezing = true;
    try { await store.freeze(candidate.track); } finally { freezing = false; release(); }
  }
</script>

<svelte:window onkeydown={(e) => { if (open && e.key === 'Escape') { e.preventDefault(); close(); } }} />
<button bind:this={trigger} class="load" class:high={estimate && report && report.load >= 0.8}
  aria-expanded={open} aria-controls="performance-panel" title="Playback load and headroom" onclick={toggle}>
  LOAD <b>{estimate && report ? pct(report.load) : '—'}</b>
</button>
{#if open}
  <div id="performance-panel" class="panel" role="dialog" aria-labelledby="performance-title">
    <header>
      <div><span class="eyebrow">PLAYBACK</span><h2 id="performance-title">Performance</h2></div>
      <button bind:this={dismiss} class="close" aria-label="Close performance panel" onclick={close}>×</button>
    </header>
    {#if report}
      <div class="headline">
        <div><span>LOAD</span><strong>{estimate ? pct(report.load) : '—'}</strong></div>
        <div><span>HEADROOM</span><strong>{estimate ? pct(report.headroom) : '—'}</strong></div>
        <div><span>DISPLAY TARGET</span><strong>{report.fps}<small> fps</small></strong></div>
      </div>
      <div class="bar" role="meter" aria-label="Playback load" aria-valuemin="0" aria-valuemax="100"
        aria-valuenow={estimate ? Math.max(0, Math.min(100, Math.round(report.load * 100))) : undefined}
        aria-valuetext={estimate ? pct(report.load) : 'Waiting for an estimate'}>
        <i class:high={report.load >= 0.8} style:width={`${estimate ? Math.max(0, Math.min(100, report.load * 100)) : 0}%`}></i>
      </div>
      <p class="note">{!active ? 'Start audio to measure playback load.' : report.calibration === 'pending'
        ? 'Calibrating playback load…' : report.calibration === 'unavailable'
        ? 'Load estimate unavailable on this device.' : 'Estimated from module costs and audio deadlines.'}</p>
      <dl>
        <div title="Pressure from clock jitter, scheduling and block delivery."><dt>Renderer</dt><dd>{measured ? pct(report.renderer) : '—'}</dd></div>
        <div title="Time spent handling audio clocks on the main thread as a fraction of the audio time advanced, at the 99th percentile."><dt>Clock work</dt><dd>{active && report.mainThread !== undefined ? pct(report.mainThread) : '—'}</dd></div>
        <div><dt>XRUNs</dt><dd>{store.xruns}</dd></div>
        {#if active && report.liveSidechain}
          {@const input = report.liveSidechain}
          <div title="Counts underflows, overflows and capture realignments since arming. A single stall can cause multiple events. Automatic lead increases wait for the live sidechain to disconnect unless playback starves.">
            <dt>Input gaps</dt><dd>{input === 'pending' ? 'arming' : input.underflows + input.overflows + (input.resyncs ?? 0)}</dd>
          </div>
        {/if}
        <div title="Estimated time from a live key press through render-ahead and the output device."><dt>Scheduled</dt><dd>{active ? store.liveMs + ' ms' : '—'}</dd></div>
        <div title="99% of recent blocks were submitted within this time."><dt>Reply p99</dt><dd>{measured ? ms(report.replyP99) : '—'}</dd></div>
        <div title="95% of recent blocks had at least this much time left before playback."><dt>Margin p5</dt><dd>{measured ? ms(report.marginP5) : '—'}</dd></div>
        <div><dt>Horizon</dt><dd>{store.horizon} ms · {store.lockedHorizon !== null ? 'locked' : 'auto'}</dd></div>
        {#if !store.studio.audio.native}
          <div title="Output latency estimate provided by the browser."><dt>Output</dt><dd>{active && store.studio.audio.latency > 0 ? ms(store.studio.audio.latency * 1000) : '—'}</dd></div>
        {/if}
        {#if store.studio.audio.native}
          <div title="99th percentile of callback time and of the share of each callback’s own budget, measured independently.">
            <dt>Callback p99</dt>
            <dd>{#if active && report.callbackMs > 0}{report.callbackMs.toFixed(2)} ms{#if report.callbackBudgetShare !== undefined} · {pct(report.callbackBudgetShare)}{/if}{:else}—{/if}</dd>
          </div>
        {/if}
      </dl>
      {#if active && report.stalled}
        <p class="note" role="status">Waiting for an overdue audio block.</p>
      {/if}
      {#if active && report.browserOutput?.underruns}
        <p class="note">The browser reported {report.browserOutput.underruns} output underrun{report.browserOutput.underruns === 1 ? '' : 's'} ({ms(report.browserOutput.underrunMs)}) since audio started.</p>
      {/if}
      {#if active && report.overBudgetCallbacks}
        <p class="note">{report.overBudgetCallbacks} native callback{report.overBudgetCallbacks === 1 ? '' : 's'} exceeded the device budget since the engine started.</p>
      {/if}
      <label class="quality">
        <span><b>Adaptive quality</b><small>Temporarily lower detail on supported modules when audio is under pressure. Turn off to restore.</small></span>
        <input type="checkbox" checked={report.adaptiveQuality} onchange={(e) => quality(e.currentTarget.checked)} />
      </label>
      {#if report.reduced}<p class="note">{report.reduced} module{report.reduced === 1 ? '' : 's'} currently reduced.</p>{/if}
      {#if active && report.tracks.length}
        <div class="costs">
          <span class="eyebrow">MOST DSP TIME PER BLOCK</span>
          {#each report.tracks.slice(0, 3) as cost}
            <div><span>{chainName(store.project, cost.track)}</span><b>{cost.ms.toFixed(2)} ms</b></div>
          {/each}
        </div>
      {/if}
      <div class="actions">
        <button onclick={calibrate} disabled={report.calibration === 'pending'}>RECALIBRATE</button>
        <button disabled={!candidate || freezing} onclick={() => void freeze()} onpointerenter={pin} onpointerleave={release}
          onfocus={pin} onblur={release} title={candidate ? 'Render this timeline track to audio. Unfreeze to edit it again.' : 'No eligible track with a timeline region'}>
          {freezing ? 'FREEZING…' : candidate ? `FREEZE ${chainName(store.project, candidate.track)}` : 'NO TRACK TO FREEZE'}
        </button>
      </div>
    {:else}<p class="note">Waiting for playback diagnostics…</p>{/if}
  </div>
{/if}

<style>
  .load { flex: none; cursor: pointer; border: 1px solid var(--line2); border-radius: 3px; background: var(--cell); color: var(--muted); font: 800 9px var(--mono); padding: 1px 5px; letter-spacing: .04em; }
  .load b { color: var(--green); } .load.high b { color: var(--yellow); }
  .panel { position: fixed; bottom: 30px; left: 10px; z-index: 1200; width: min(382px, calc(100vw - 20px)); max-height: calc(100dvh - 42px); overflow: auto; box-sizing: border-box; padding: 16px; background: var(--panel); border: 1px solid var(--line2); border-radius: 5px; color: var(--text); white-space: normal; font: 11px var(--mono); }
  header { display: flex; justify-content: space-between; align-items: start; } h2 { margin: 3px 0 12px; font: 700 17px var(--sans); } .eyebrow, .headline span { color: var(--muted); font-size: 9px; font-weight: 800; letter-spacing: .09em; }
  .close { border: 0; background: none; color: var(--muted); font-size: 22px; cursor: pointer; line-height: 1; }
  .headline { display: flex; justify-content: space-between; } .headline div { display: grid; gap: 5px; } .headline strong { font-size: 20px; } .headline small { font-size: 10px; color: var(--muted); }
  .bar { height: 4px; background: var(--line2); margin: 11px 0 7px; border-radius: 4px; overflow: hidden; } .bar i { display: block; height: 100%; background: var(--green); } .bar i.high { background: var(--yellow); }
  .note { margin: 8px 0; color: var(--muted); font-size: 10px; line-height: 1.5; } dl { display: grid; grid-template-columns: 1fr 1fr; gap: 7px 16px; margin: 14px 0; } dl div { display: flex; justify-content: space-between; gap: 8px; } dt { color: var(--muted); } dd { margin: 0; font-weight: 700; }
  .quality { display: flex; gap: 12px; justify-content: space-between; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); } .quality span { display: grid; gap: 4px; } .quality small { color: var(--muted); line-height: 1.4; } .quality input { accent-color: var(--green); width: 16px; height: 16px; }
  .costs { display: grid; gap: 5px; margin: 4px 0 12px; }
  .costs div { display: flex; justify-content: space-between; gap: 8px; }
  .costs span, .actions button { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .costs b { flex-shrink: 0; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; } .actions button { border: 1px solid var(--line2); background: var(--cell); color: var(--text); border-radius: 3px; padding: 6px 8px; font: 800 9px var(--mono); cursor: pointer; } .actions button:disabled { opacity: .45; cursor: default; }
</style>
