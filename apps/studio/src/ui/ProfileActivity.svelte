<script lang="ts">
  /**
   * PROFILE › ACTIVITY: FEED's list for one person, their items and the comments they left on other wubl content,
   * with the same toggles and player, and the selected card's comments on the right.
   */
  import { onDestroy, untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { account } from '../nostr/account.svelte.ts';
  import { FeedModel } from '../nostr/feed.svelte.ts';
  import FeedList from './FeedList.svelte';
  import FeedComments from './FeedComments.svelte';

  let { store, pubkey }: { store: Store; pubkey: string } = $props();

  const m = untrack(() => new FeedModel(store, pubkey));
  // Signing in or out reads again, in the account's session or an ownerless one.
  $effect(() => { void account.pubkey; untrack(() => void m.connect()); });
  onDestroy(() => m.close());
</script>

<main class="mid" data-profile-activity={pubkey}><FeedList model={m} {store} /></main>
<aside class="side"><FeedComments model={m} /></aside>

<style>
  .mid { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .side { min-height: 0; overflow: hidden; border-left: 1px solid var(--line); }
</style>
