<script lang="ts">
  /**
   * FEED's type toggles and cards: FEED's window and PROFILE › ACTIVITY (a model with an author) both show this. Only
   * the cards on screen ask for waveforms and, after a short dwell, for their reactions, zaps and comments.
   */
  import { onMount, untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import type { FeedModel } from '../nostr/feed.svelte.ts';
  import { FEED_LABELS } from '../nostr/feed-types.ts';
  import FeedItem from './FeedItem.svelte';
  import FeedZap from './FeedZap.svelte';

  let { model, store }: { model: FeedModel; store: Store } = $props();

  const items = $derived(model.items);
  const p = $derived(model.list.progress);
  const zapping = $derived(model.zapping ? model.list.items.find((i) => i.key === model.zapping) ?? null : null);
  let list: HTMLDivElement;
  const onScreen = new Set<string>();
  let observer: IntersectionObserver | undefined;

  const report = () => model.see(items.filter((i) => onScreen.has(i.key)));
  function watch(node: HTMLElement, key: string) {
    node.dataset.key = key;
    observer?.observe(node);
    return { destroy() { observer?.unobserve(node); onScreen.delete(key); } };
  }
  onMount(() => {
    observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const key = (e.target as HTMLElement).dataset.key ?? '';
        if (e.isIntersecting) onScreen.add(key); else onScreen.delete(key);
      }
      report();
    }, { root: list });
    for (const node of list.querySelectorAll<HTMLElement>('[data-key]')) observer.observe(node);
    return () => observer?.disconnect();
  });
  // New cards, a replaced card or a type switched off: what is on screen changed even if nothing scrolled.
  $effect(() => { void items; untrack(report); });
</script>

<div class="types" role="group" aria-label="Types">
  {#each FEED_LABELS as t (t.id)}
    {@const on = model.types.includes(t.id)}
    <button class="type" class:on aria-pressed={on} onclick={() => model.toggleType(t.id)} data-feed-toggle={t.id} data-on={on}><span class="sq"></span>{t.label}</button>
  {/each}
</div>

<div class="list" bind:this={list} data-feed-list data-count={items.length} data-done={model.list.done}>
  {#if model.list.error}
    <p class="msg bad" title={model.list.error}>{model.list.error}</p>
  {:else if !items.length && !model.list.done}
    <div data-feed-loading>
      {#each [0, 1, 2] as i (i)}<div class="ghost"></div>{/each}
      <p class="msg mono">{p.answered} OF {p.relays} {p.relays === 1 ? 'RELAY' : 'RELAYS'} ANSWERED</p>
    </div>
  {:else if !items.length}
    <div class="empty" data-feed-empty>
      {#if model.list.items.length}
        <p class="msg">Nothing of the types switched on.</p>
      {:else if !model.author && model.source !== 'global'}
        <p class="msg">Nothing from your follows yet</p>
        <span class="widen">
          {#if model.source === 'following'}<button class="sec" onclick={() => model.setSource('network')} data-feed-widen="network">+ THEIR FOLLOWS</button>{/if}
          <button class="sec" onclick={() => model.setSource('global')} data-feed-widen="global">GLOBAL</button>
        </span>
      {:else}
        <p class="msg">Nothing here yet.</p>
      {/if}
    </div>
  {/if}
  {#each items as item (item.key)}
    <div use:watch={item.key}><FeedItem {item} {model} {store} /></div>
  {/each}
</div>

{#if zapping}{#key zapping.key}<FeedZap {model} item={zapping} />{/key}{/if}

<style>
  .types { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 10px 18px; border-bottom: 1px solid var(--line); flex-shrink: 0; }
  .type { display: flex; align-items: center; gap: 6px; background: none; border: 0; padding: 0; color: var(--muted); font: 600 10px var(--mono); letter-spacing: 0.12em; cursor: pointer; }
  .type.on { color: var(--text); }
  .sq { width: 7px; height: 7px; border: 1px solid currentColor; box-sizing: border-box; }
  .type.on .sq { background: currentColor; }
  .list { flex: 1; min-height: 0; overflow-y: auto; }
  .ghost { height: 92px; margin: 14px 18px; border: 1px dashed var(--line2); border-radius: 3px; }
  .msg { margin: 18px; font: 14px var(--sans); color: var(--muted); }
  .msg.mono { font: 10px var(--mono); letter-spacing: 0.12em; }
  .msg.bad { color: var(--pink); font: 11px var(--mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .empty .msg { color: var(--text); font-size: 18px; font-weight: 700; margin-bottom: 10px; }
  .widen { display: flex; gap: 8px; margin: 0 18px; }
  .sec { height: 26px; padding: 0 12px; border: 1px solid var(--line2); border-radius: 3px; background: none; color: var(--text); font: 800 11px var(--mono); cursor: pointer; }
</style>
