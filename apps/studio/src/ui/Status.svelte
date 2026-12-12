<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  let { store, hint }: { store: Store; hint: string } = $props();
  const NAMES = { left: 'BROWSER', centre: 'CENTRE', bottom: 'EDITOR', right: 'SIDEBAR' } as const;
</script>

<footer class="mono">
  <span>FOCUS <b class="o">{NAMES[store.focus]}</b></span>
  <span>HORIZON <b>{store.horizon}ms</b>
    <button title="Horizon: adaptive, or locked" onclick={() => store.setHorizonLock(store.studio.horizonLock === null ? 150 : store.studio.horizonLock === 150 ? 20 : null)}>
      {store.studio.horizonLock === null ? 'AUTO' : store.studio.horizonLock === 150 ? 'SAFE 150' : 'TIGHT 20'}
    </button>
  </span>
  <span>LIVE <b>{store.liveMs}ms</b></span>
  <span>XRUN <b class:g={store.xruns === 0} class:y={store.xruns > 0}>{store.xruns}</b></span>
  <span>INC <b>{store.incPerSec}/s</b></span>
  <span>MODULES <b>{store.devices.filter((d) => d.status !== 'stopped').length}</b>{#if store.devices.some((d) => d.status === 'stopped')} <b class="p">{store.devices.filter((d) => d.status === 'stopped').length} STOPPED</b>{/if}</span>
  {#if store.audioError}
    <button class="y" title={store.audioError} onclick={() => location.reload()}>AUDIO OFF · RETRY</button>
  {:else if store.studio.audio.native}
    <b class="g" title={store.studio.audio.driver}>{store.audioRunning ? store.studio.audio.driver === 'simulated' ? 'TEST CLOCK' : 'NATIVE' : 'STARTING'}</b>
  {/if}
  <span class="hint">{hint}</span>
  {#if store.status}<span class="st">{store.status}</span>{/if}
</footer>

<style>
  footer { height: 22px; flex-shrink: 0; display: flex; align-items: center; gap: 14px; padding: 0 10px; background: var(--panel); border-top: 1px solid var(--line); font-size: 10px; color: var(--muted); white-space: nowrap; overflow: hidden; }
  b { color: var(--text); }
  b.o { color: var(--orange); }
  b.g { color: var(--green); }
  b.y { color: var(--yellow); }
  b.p { color: var(--pink); }
  button { border: 1px solid var(--line2); border-radius: 2px; background: transparent; color: var(--text); padding: 0 4px; font: 700 9px var(--mono); }
  .hint { margin-left: auto; overflow: hidden; text-overflow: ellipsis; }
  .st { color: var(--text); }
</style>
