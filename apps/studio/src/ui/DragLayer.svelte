<script lang="ts">
  import type { Store } from '../state.svelte.ts';

  /** What a drag looks like: the source outlined, a lifted ghost, the target (box or insertion bar), a + when ⌥ copies. */
  let { store }: { store: Store } = $props();
  const d = $derived(store.dragView);
</script>

{#if d}
  <div class="layer" aria-hidden="true" data-drag-layer>
    {#if d.source}<div class="src" style:left="{d.source.left}px" style:top="{d.source.top}px" style:width="{d.source.width}px" style:height="{d.source.height}px"></div>{/if}
    {#if d.rect}<div class="drop" style:left="{d.rect.left}px" style:top="{d.rect.top}px" style:width="{d.rect.width}px" style:height="{d.rect.height}px"></div>{/if}
    {#if d.bar}<div class="bar" style:left="{d.bar.x}px" style:top="{d.bar.y}px" style:width="{Math.max(3, d.bar.w)}px" style:height="{Math.max(3, d.bar.h)}px"></div>{/if}
    <div class="ghost" class:dark={d.ghost.dark} style:left="{d.x - d.ghost.dx}px" style:top="{d.y - d.ghost.dy}px" style:width="{d.ghost.w}px" style:height="{Math.min(d.ghost.h, 64)}px" style:--c={d.ghost.color}>
      <span>{d.ghost.label}</span>
      {#if d.copy}<b class="plus">+</b>{/if}
    </div>
    {#if d.tip}<div class="tip" style:left="{d.x + 14}px" style:top="{d.y + 18}px" data-drag-tip>{d.tip}</div>{/if}
  </div>
{/if}

<style>
  .layer { position: fixed; inset: 0; z-index: 990; pointer-events: none; }
  .src { position: absolute; border: 1.5px solid var(--text); border-radius: 3px; }
  .drop { position: absolute; border: 1.5px dashed var(--text); border-radius: 3px; background: rgba(237, 237, 240, 0.08); }
  .bar { position: absolute; background: var(--text); border-radius: 1px; box-shadow: 0 0 0 1px var(--ground); }
  .ghost { position: absolute; background: var(--c); color: var(--ground); opacity: 0.88; border-radius: 3px; box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55); display: flex; align-items: flex-start; padding: 4px 8px; font: 700 11px var(--mono); overflow: visible; }
  .ghost.dark { color: var(--text); background: color-mix(in srgb, var(--c) 30%, var(--card)); border: 1px solid var(--c); }
  .ghost span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .plus { position: absolute; right: -8px; top: -8px; width: 16px; height: 16px; border-radius: 50%; background: var(--text); color: var(--ground); font: 800 13px/16px var(--sans); text-align: center; }
  .tip { position: absolute; background: var(--text); color: var(--ground); font: 700 10px var(--mono); padding: 3px 6px; border-radius: 2px; letter-spacing: 0.04em; white-space: nowrap; }
</style>
