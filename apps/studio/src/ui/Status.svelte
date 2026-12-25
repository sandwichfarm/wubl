<script lang="ts">
  import Performance from './Performance.svelte';
  import type { Store } from '../state.svelte.ts';
  import { openSettings } from '../settings/live.svelte.ts';
  import { readOutput } from '../audio/output.ts';
  import { publishing } from '../nostr/publishing.svelte.ts';
  import { RENDER_REASON } from '../live-render.ts';
  import { exportJobs } from '../export-job.svelte.ts';
  let recovering = $state(false);
  let { store, hint }: { store: Store; hint: string } = $props();
  const db = (x: number) => (x > 1e-4 ? `${Math.round(20 * Math.log10(x))} dB` : '-inf');
  const mss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const NAMES = { left: 'BROWSER', centre: 'CENTRE', bottom: 'EDITOR', right: 'SIDEBAR' } as const;
  const chip = $derived(publishing.chip);
  const out = $derived(readOutput(store.audioOutput));
  // ⌘⇧U (the publish queue drawer) is App's, with ⌘⇧P and ⌘⇧D: see nostrChord in keys.ts.
</script>

<footer class="mono">
  <span hidden id="render-reason">{RENDER_REASON}</span>
  {#if store.liveRender}
    <span class="render">
      <b class="y" role="progressbar" aria-label="Rendering" aria-valuenow={store.renderPercent}
        data-render-status title={RENDER_REASON}>RENDERING · {store.renderPercent}%</b>
      {#if store.renderEdited}<b data-render-edits role="status">HEARD WHEN THE RENDER ENDS</b>{/if}
      {#if store.bounceDialog?.hidden}
        <button data-bounce-show onclick={() => { if (store.bounceDialog) store.bounceDialog = { ...store.bounceDialog, hidden: false }; }}>SHOW BOUNCE</button>
      {/if}
      {#if exportJobs.job?.stage !== 'rendering'}
        <button data-render-cancel aria-label="Cancel render" onclick={() => store.cancelRender()}>CANCEL</button>
      {/if}
    </span>
  {/if}
  <Performance {store} />
  <span>FOCUS <b class="o">{NAMES[store.focus]}</b></span>
  <span>HORIZON <b>{store.horizon}ms</b>
    <button data-setting="audio.horizon" title="Horizon: adaptive, or locked" onclick={() => store.setHorizonLock(store.studio.horizonLock === null ? 150 : store.studio.horizonLock === 150 ? 20 : null)}>
      {store.lockedHorizon === null ? 'AUTO' : store.lockedHorizon === 150 ? 'SAFE 150' : store.lockedHorizon === 20 ? 'TIGHT 20' : `LOCK ${store.lockedHorizon}`}
    </button>
  </span>
  <span title="Estimated delay for a scheduled live note, including render-ahead, one processing block and reported output latency.">LIVE <b>{store.liveMs}ms</b></span>
  <span title="Total missed audio deadlines across tracks, returns and master. The count stays put when playback catches up.">XRUN <b class:g={store.xruns === 0} class:y={store.xruns > 0}>{store.xruns}</b></span>
  <span title="Module render requests and block replies per second. Each completed render counts twice.">FLOW <b>{store.flowPerSec}/s</b></span>
  <span data-module-health title={store.studio.healthLog.slice(-6).map((e) => `${new Date(e.at).toLocaleTimeString()} ${e.kind}${e.track < 0 ? '' : ` (track ${e.track + 1})`}: ${e.what}, ${e.reason}`).join('\n') || 'every module running'}>MODULES <b>{store.devices.filter((d) => d.status !== 'stopped').length}</b>{#if store.devices.some((d) => d.status === 'stopped')} <b class="p">{store.devices.filter((d) => d.status === 'stopped').length} STOPPED</b> <button class="p" disabled={recovering} onclick={async () => { recovering = true; try { const r = await store.studio.recover(); store.status = r.map((h) => `${h.title}: ${h.state}`).join(' · '); } finally { recovering = false; } }}>{recovering ? 'RECOVERING…' : 'RECOVER'}</button>{:else if store.studio.healthLog.some((e) => e.what === 'restarted' && Date.now() - e.at < 60000)} <b class="y">RESTARTED</b>{/if}</span>
  {#if store.audioError}
    <button class="y" data-audio-off title={`The audio engine stopped: ${store.audioError}. Nothing plays until it runs again. Click to start it again.`} onclick={() => void store.studio.restartAudio()}>AUDIO OFF · RETRY</button>
  {:else if store.audioRestarting}
    <b class="y" data-audio-restarting title={`The audio engine stopped (${store.audioRestarting}) and is starting again`}>AUDIO RESTARTING…</b>
  {:else if store.studio.audio.native}
    <b class="g" title={store.studio.audio.driver}>{store.audioRunning ? store.studio.audio.driver === 'simulated' ? 'TEST CLOCK' : 'NATIVE' : 'STARTING'}</b>
  {/if}
  {#if store.audioOutput && store.studio.audio.pickOutput && !store.audioError}
    <button class="outdev" class:y={!!out.alert} data-audio-output data-setting="audio.output" title={[`Sound goes to ${out.line}`, 'Click to choose the output'].join('\n')} onclick={() => openSettings('audio.output')}>{out.alert ? `${out.alert} · ` : ''}{store.audioOutput.name || 'SETTINGS'}</button>
  {/if}
  {#if exportJobs.job && !exportJobs.open}
    {@const j = exportJobs.job}
    <button class="pub" class:g={j.stage === 'done' && !j.missing?.length} class:y={!!j.waiting || (j.stage === 'done' && !!j.missing?.length)} class:p={j.stage === 'failed'} data-export-chip={j.stage} title={exportJobs.active ? `Exporting ${j.title}: show it (⌘E)` : 'Show the export'} onclick={() => exportJobs.review()}>{j.stopping ? 'EXPORT CANCELLING' : j.waiting ? 'EXPORT WAITING' : j.stage === 'encoding' ? 'ENCODING · SHOW EXPORT' : j.stage === 'rendering' ? 'SHOW EXPORT' : j.stage === 'saving' ? `EXPORT SAVING ${j.saved}/${j.files.length}` : j.stage === 'done' ? j.missing?.length ? 'EXPORT INCOMPLETE' : 'EXPORT DONE' : j.stage === 'failed' ? 'EXPORT FAILED' : 'EXPORT STOPPED'}</button>
  {/if}
  {#if publishing.queue.jobs.length}
    <button class="pub" class:sig={chip.signing > 0} class:on={publishing.queueOpen} data-nostr-queue-chip aria-expanded={publishing.queueOpen}
      title="Publish queue (⌘⇧U) · uploads never touch the audio thread" onclick={() => publishing.toggleQueue()}>{chip.signing ? `✎ ${chip.signing} · ` : ''}{chip.active ? `PUBLISH ${chip.done}/${chip.total}${publishing.rateText ? ' · ' + publishing.rateText : ''}` : 'PUBLISH QUEUE'}</button>
  {/if}
  {#if store.take}
    <span class="in" data-take-status={store.take.phase}>IN ● {db(store.liveLevel)} · TAKE {mss(store.take.seconds)}{store.take.phase === 'waiting' ? ' · WAITING' : store.take.phase === 'finishing' ? ' · ENDING' : ''}</span>
  {:else if store.armed !== null}
    <span class="in armed" data-armed-status={store.armed} title="With ● on, launching an empty cell on this track records a take">IN ● {store.live === 'on' ? db(store.liveLevel) : store.live === 'pending' ? 'ASKING' : store.live === 'denied' ? 'DENIED' : 'OFF'} · ARMED {store.project.tracks[store.armed]?.name ?? ''}</span>
  {/if}
  {#if store.grooveOnly}<span class="go" data-groove-only-status title="Started from a clip: the timeline is silent and the song waits at +SONG. +SONG brings it in under the clips; ↩ brings it in with every track on its timeline; stopping the last clip stops.">GROOVE ONLY · SONG PARKED</span>{/if}
  <span class="hint">{store.liveRender ? '' : hint}</span>
  {#if store.status && store.status !== RENDER_REASON}<span class="st" title={store.status}>{store.status}</span>{/if}
</footer>
{#if publishing.queueOpen}{#await import('./Queue.svelte') then Q}<Q.default />{/await}{/if}

<style>
  footer { height: 22px; flex-shrink: 0; display: flex; align-items: center; gap: 14px; padding: 0 10px; background: var(--panel); border-top: 1px solid var(--line); font-size: 10px; color: var(--muted); white-space: nowrap; overflow: hidden; }
  b { color: var(--text); }
  b.o { color: var(--orange); }
  b.g { color: var(--green); }
  b.y { color: var(--yellow); }
  b.p { color: var(--pink); }
  button { border: 1px solid var(--line2); border-radius: 2px; background: transparent; color: var(--text); padding: 0 4px; font: 700 9px var(--mono); }
  .outdev { max-width: 260px; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; }
  button.y { color: var(--yellow); border-color: var(--yellow); }
  .in { color: var(--pink); font-weight: 800; }
  .go { color: var(--orange); font-weight: 800; }
  .in.armed { font-weight: 700; }
  .hint { margin-left: auto; overflow: hidden; text-overflow: ellipsis; }
  .render { display: flex; flex: none; align-items: center; gap: 10px; }
  .st { color: var(--text); overflow: hidden; text-overflow: ellipsis; }
  .pub { color: var(--blue); border-color: var(--blue); cursor: pointer; }
  .pub.sig { color: var(--orange); border-color: var(--orange); }
  .pub.g { color: var(--green); border-color: var(--green); }
  .pub.p { color: var(--pink); border-color: var(--pink); }
  .pub { flex-shrink: 0; }
  .pub.on { background: var(--card); }
</style>
