<script lang="ts">
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  /** A place a module's own pixels can appear. The highest-priority slot on screen gets the frame. */
  let { store, pri, height = '100%' }: { store: Store; pri: number; height?: string } = $props();
  let el: HTMLDivElement | undefined = $state();
  $effect(() => { const e = el; const p = pri; if (e) return untrack(() => store.registerSurface(e, p)); });
  const hello = $derived(store.hello(store.selectedDevice));
  const mine = $derived(!!el && store.surfaceSlot === el);
</script>

<div class="slot" bind:this={el} style:height style:border-color={hello?.color ?? 'var(--line2)'}>
  {#if !hello?.surface}
    <span class="label">{hello ? `${hello.name.toUpperCase()} HAS NO SURFACE` : 'NO MODULE'}</span>
  {:else if !mine}
    <span class="label">SURFACE SHOWN IN ANOTHER PANE</span>
  {/if}
</div>

<style>
  .slot { flex-shrink: 0; margin: 6px 8px 0; border: 1px solid; border-radius: 3px; background: #050507; display: flex; align-items: center; justify-content: center; min-height: 60px; }
</style>
