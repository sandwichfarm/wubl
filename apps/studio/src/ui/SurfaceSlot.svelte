<script lang="ts">
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { liveControl } from './live-control.ts';
  import Reports from './Reports.svelte';
  /**
   * A place a module's own interface can appear: one module (`id`) or whichever is selected.
   * Each module has one frame; it goes into its highest-priority slot on screen.
   */
  let { store, pri, id = null, z = 5, height = '100%', bare = false }: { store: Store; pri: number; id?: string | null; z?: number; height?: string; bare?: boolean } = $props();
  let el: HTMLDivElement | undefined = $state();
  $effect(() => { const e = el; const p = pri; const i = id; const zz = z; if (e) return untrack(() => store.registerSurface(e, p, i, zz)); });
  const ref = $derived(id ? store.findDevice(id)?.ref ?? null : store.selectedDevice);
  const hello = $derived(store.hello(ref));
  const shownIn = $derived(ref ? store.slotFor(ref.id) : null);
  const inWindow = $derived(!!ref && store.windows.some((w) => w.id === ref.id));
  let face: HTMLButtonElement | undefined = $state();

  // App makes the frame inert on its next animation frame. Keep the same tab stop
  // while rendering, then hand focus back only if the musician stayed here.
  $effect.pre(() => {
    const button = face;
    const instance = button?.dataset.renderFace;
    if (!button || !instance) return;
    const frame = store.studio.frameOf(instance);
    if (!frame) return;
    if (store.liveRender) {
      if (document.activeElement === frame || document.activeElement === el) button.focus({ preventScroll: true });
    } else if (document.activeElement === button) {
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body || frame.inert || store.slotFor(instance)?.el !== el) return;
        if (store.overlay || store.finder || store.help) return;
        // Only interactive frames accept keys. The others leave shortcuts with the studio.
        (frame.dataset.interactive ? frame : el)?.focus({ preventScroll: true });
      });
    }
  });
</script>

<div class="slot" class:bare bind:this={el} style:height style:border-color={hello?.color ?? 'var(--line2)'}
  role="group" tabindex="-1" aria-label={hello ? `${hello.name} module surface` : 'Module surface'} data-surface-slot={shownIn?.el === el ? ref?.id : undefined}>
  {#if !hello?.surface && hello?.reports && ref}
    <!-- Protocol 0.6: a module with no surface of its own that reports on performances shows its report here. -->
    <div class="rep"><Reports {store} id={ref.id} /></div>
  {:else if !hello?.surface}
    <span class="label">{hello ? `${hello.name.toUpperCase()} HAS NO SURFACE` : 'NO MODULE'}</span>
  {:else if shownIn?.el !== el}
    {#if inWindow && ref}
      <button class="label back" title="Close the window and show the interface here" data-surface-back={ref.id} onclick={(e) => { e.stopPropagation(); store.closeWindow(ref.id); }}>OPEN IN ITS WINDOW · SHOW HERE</button>
    {:else}
      <span class="label">SURFACE SHOWN IN ANOTHER PANE</span>
    {/if}
  {:else if store.liveRender && ref}
    <button class="face" bind:this={face} data-render-face={ref.id} aria-label="{hello.name} module surface" {...liveControl(store)}></button>
  {/if}
</div>

<style>
  .slot { flex-shrink: 0; margin: 6px 8px 0; border: 1px solid; border-radius: 3px; background: #050507; display: flex; align-items: center; justify-content: center; min-height: 60px; }
  .rep { align-self: stretch; width: 100%; overflow: auto; }
  .slot.bare { margin: 0; border: 0; border-radius: 0; min-height: 0; }
  .slot:focus-visible { outline: 2px solid var(--orange); }
  .face { width: 100%; height: 100%; border: 0; padding: 0; background: transparent; outline-offset: -2px; }
  .back { background: none; border: 1px solid var(--line2); border-radius: 2px; padding: 6px 10px; font: inherit; color: var(--muted); cursor: pointer; }
  .back:hover { color: var(--text); border-color: var(--text); }
</style>
