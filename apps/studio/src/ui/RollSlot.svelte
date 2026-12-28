<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  import Roll from './Roll.svelte';

  let { store }: { store: Store } = $props();
  const active = $derived(store.bottomView === 'roll');
  let visited = $state(false);
  // Only keep a grid that was actually opened in this pane during playback.
  $effect(() => {
    if (!store.playing) visited = false;
    else if (active) visited = true;
  });
</script>

{#if active || visited}
  <Roll {store} pane="bottom" {active} />
{/if}
