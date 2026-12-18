<script lang="ts">
  /** FILE › Open link…, and a song opening from its link: progress, then the song, or what is wrong with the link. */
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { openLink } from '../nostr/open-link.svelte.ts';
  import { formatRate } from '../nostr/store.ts';

  let { store }: { store: Store } = $props();
  let text = $state('');
  let box = $state<HTMLDivElement>(), field = $state<HTMLInputElement>();
  $effect(() => { const el = field ?? box; if (el) untrack(() => el.focus()); });
  const mb = (n: number) => (n / 1e6).toFixed(n < 1e7 ? 1 : 0);
  const p = $derived(openLink.progress);
  function go(e?: Event) { e?.preventDefault(); const link = text; text = ''; void openLink.start(store, link); }
  function onkey(e: KeyboardEvent) { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); openLink.close(); } }
</script>

<div class="scrim" role="presentation"></div>
<div class="link" role="dialog" aria-label="Open link" tabindex="-1" bind:this={box} onkeydown={onkey} data-open-link={openLink.busy ? 'busy' : openLink.problem ? 'problem' : 'ask'}>
  {#if openLink.busy}
    <div class="hd"><b>Opening an unlisted song</b><span class="dim">{formatRate(openLink.rate)}</span></div>
    <div class="pad">
      {#if p}
        {#if p.kept > 0}<div class="box" data-open-link-resumed>Resumed. {mb(p.kept)} MB is already here.</div>{/if}
        <div class="track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(100 * p.bytes / Math.max(1, p.total))}><i style:width="{100 * p.bytes / Math.max(1, p.total)}%"></i></div>
        <div data-open-link-progress>{p.checked} of {p.files} files checked · {mb(p.bytes)} of {mb(p.total)} MB</div>
        {#if p.current}<div class="dim cut">{p.current.path} · {p.current.part} of {p.current.parts} parts</div>{/if}
      {:else}<div class="dim">{openLink.status || 'looking for the song'}…</div>{/if}
      <div class="acts"><button onclick={() => openLink.close()} data-open-link-stop>STOP · KEEPS WHAT ARRIVED</button></div>
    </div>
  {:else if openLink.problem}
    {@const x = openLink.problem}
    <div class="pad">
      <div class="box bad" role="alert" data-open-link-problem><b>{x.title}</b><br /><span class="dim">{x.text}</span></div>
      <div class="acts">
        {#if x.action === 'retry'}<button class="go" onclick={() => openLink.retry(store)} data-open-link-retry>TRY AGAIN</button>{/if}
        {#if x.action === 'paste'}<button onclick={() => openLink.another()} data-open-link-another>PASTE ANOTHER LINK</button>{/if}
        <button onclick={() => openLink.close()} data-open-link-close>CLOSE</button>
      </div>
    </div>
  {:else}
    <div class="hd"><b>Open link</b></div>
    <form class="pad" onsubmit={go}>
      <input bind:this={field} bind:value={text} placeholder="Paste a wubl link" aria-label="Link" autocomplete="off" spellcheck="false" data-open-link-input />
      <div class="acts"><button class="go" type="submit" disabled={!text.trim()} data-open-link-go>OPEN</button><button type="button" onclick={() => openLink.close()}>CANCEL</button></div>
      <div class="dim">The key stays in this browser. It is never sent to a server.</div>
    </form>
  {/if}
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 46; background: rgba(0, 0, 0, 0.45); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
  .link { position: fixed; z-index: 47; left: 50%; top: 110px; transform: translateX(-50%); width: min(600px, calc(100vw - 32px)); background: var(--panel); border: 1px solid var(--line2); border-radius: 4px; outline: none;
    font: 12px/1.5 var(--mono); color: var(--text); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6); }
  .hd { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  .hd b { font: 700 17px var(--sans); }
  .pad { padding: 16px; display: grid; gap: 12px; }
  .dim { color: var(--muted); }
  .cut { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .box { border: 1px solid var(--line2); background: var(--card); border-radius: 3px; padding: 10px 12px; overflow-wrap: anywhere; }
  .box.bad { border-color: var(--pink); }
  .track { height: 4px; background: var(--line2); border-radius: 2px; overflow: hidden; }
  .track i { display: block; height: 100%; background: var(--green); }
  input { background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; padding: 9px 11px; color: var(--text); font: 12px var(--mono); min-width: 0; }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; }
  button { padding: 8px 14px; border-radius: 3px; border: 1px solid var(--line2); background: none; color: var(--text); font: 700 11px var(--mono); letter-spacing: 0.06em; cursor: pointer; }
  .go { background: var(--orange); border-color: var(--orange); color: var(--ground); }
  button:disabled { opacity: 0.4; cursor: default; }
</style>
