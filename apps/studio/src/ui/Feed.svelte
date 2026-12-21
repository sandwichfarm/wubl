<script lang="ts">
  /**
   * FEED (⌘⇧F): what the people you follow, their follows or everyone published, newest first, and what was said about
   * it. Scope tabs in the bar, type toggles and the cards in the middle, the selected card's comments on the right.
   * Signed out it reads GLOBAL and cannot react or comment; zaps still work.
   */
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import type { Source } from '../nostr/discover.ts';
  import { account, openSignIn } from '../nostr/account.svelte.ts';
  import { closeFeed, FeedModel } from '../nostr/feed.svelte.ts';
  import FeedList from './FeedList.svelte';

  let { store }: { store: Store } = $props();

  const SOURCES: { id: Source; label: string }[] = [
    { id: 'following', label: 'FOLLOWS' }, { id: 'network', label: '+ THEIR FOLLOWS' }, { id: 'global', label: 'GLOBAL' },
  ];
  const m = untrack(() => new FeedModel(store));
  let root: HTMLDivElement;
  const p = $derived(m.list.progress);
  const item = $derived(m.item);
  const said = $derived(item ? m.contexts[item.key]?.comments ?? [] : []);

  function onkey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (m.zapping) m.zapping = null; else closeFeed();
      return;
    }
    // Keep studio keys (SPACE, Q W E R, piano keys) out of the studio, and out of any window underneath.
    e.stopPropagation();
  }

  // Signing in or out reads again, in the account's session or an ownerless one.
  $effect(() => { void account.pubkey; untrack(() => void m.connect()); });
  onMount(() => { root?.focus(); });
  onDestroy(() => m.close());
</script>

<div class="feed" role="dialog" aria-label="Feed" tabindex="-1" bind:this={root} onkeydown={onkey} onkeyup={(e) => e.stopPropagation()}
  data-feed={m.source} data-signed-in={!!m.owner}>
  <div class="bar">
    <span class="title">FEED</span><span class="kb">⌘⇧F</span>
    <div class="scopes" role="tablist" aria-label="Whose">
      {#each SOURCES as s (s.id)}
        <button role="tab" aria-selected={m.source === s.id} class:on={m.source === s.id} disabled={!m.owner && s.id !== 'global'}
          title={!m.owner && s.id !== 'global' ? 'sign in to read your follows' : undefined} onclick={() => m.setSource(s.id)} data-feed-scope={s.id}>{s.label}</button>
      {/each}
    </div>
    {#if m.ready && !m.owner}
      <span class="ro" data-feed-read-only>READ-ONLY</span><button class="sec" onclick={openSignIn} data-feed-signin>SIGN IN</button>
    {/if}
    <span class="prog" data-feed-progress data-done={m.list.done}>{p.answered} OF {p.relays} {p.relays === 1 ? 'RELAY' : 'RELAYS'} ANSWERED</span>
    <span class="dot" class:busy={!m.list.done}></span>
    <button class="x" aria-label="Close" onclick={closeFeed}>✕</button>
  </div>

  <div class="grid">
    <main class="main"><FeedList model={m} {store} /></main>
    <!-- The selected card's comments and composer (FeedComments), and the ⚡ dialog (FeedZap, on m.zapping), go here. -->
    <aside class="side" data-feed-side={item?.key ?? ''}>
      <span class="lb">COMMENTS{item ? ` · ${item.title}` : ''}</span>
      {#if !item}<p class="dim">Select a card to read what was said about it.</p>
      {:else}<p class="dim">{said.length} {said.length === 1 ? 'comment' : 'comments'}</p>{/if}
    </aside>
  </div>
</div>

<style>
  .feed { position: fixed; inset: 0; z-index: 39; background: var(--ground); color: var(--text); display: flex; flex-direction: column; outline: none; font-family: var(--sans); }
  .bar { height: 40px; flex-shrink: 0; display: flex; align-items: center; gap: 12px; padding: 0 14px; background: var(--panel); border-bottom: 1px solid var(--line); font-family: var(--mono); }
  .title { font: 800 13px var(--mono); }
  .kb { font-size: 10px; color: var(--muted); }
  .scopes { display: flex; gap: 14px; margin-left: 12px; }
  .scopes button { background: none; border: 0; padding: 0 0 2px; color: var(--muted); font: 700 11px var(--mono); letter-spacing: 0.06em; cursor: pointer; border-bottom: 1px solid transparent; }
  .scopes button.on { color: var(--text); border-bottom-color: var(--orange); }
  .scopes button:disabled { opacity: 0.4; cursor: default; }
  .ro { font: 700 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .sec { height: 24px; padding: 0 10px; border: 1px solid var(--line2); border-radius: 3px; background: none; color: var(--text); font: 800 10px var(--mono); cursor: pointer; }
  .prog { margin-left: auto; font-size: 10px; color: var(--muted); white-space: nowrap; letter-spacing: 0.06em; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); flex-shrink: 0; }
  .dot.busy { background: var(--blue); }
  .x { background: none; border: 0; color: var(--muted); font-size: 14px; cursor: pointer; }
  .x:hover { color: var(--text); }
  .grid { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 360px; }
  .main { min-width: 0; min-height: 0; display: flex; flex-direction: column; border-right: 1px solid var(--line); }
  .side { background: var(--panel); min-height: 0; display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; overflow: hidden; }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dim { margin: 0; font: 11px var(--mono); color: var(--muted); }
</style>
