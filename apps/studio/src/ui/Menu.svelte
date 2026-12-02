<script lang="ts" module>
  export interface MenuItem { label: string; hint?: string; run?: () => void; on?: boolean; danger?: boolean; header?: boolean }
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  let { store, label, items, hot = false, align = 'left', aria }: { store: Store; label: string; items: () => MenuItem[]; hot?: boolean; align?: 'left' | 'right'; aria?: string } = $props();

  let open = $state(false);
  $effect(() => {
    if (!open) return;
    untrack(() => store.overlay++);
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.menu')) open = false; };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); open = false; } };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc, true);
    return () => { store.overlay--; window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', esc, true); };
  });
</script>

<div class="menu">
  <button class="trig" class:hot class:open aria-haspopup="menu" aria-expanded={open} aria-label={aria} onclick={() => (open = !open)}>{label} ▾</button>
  {#if open}
    <div class="pop" class:right={align === 'right'} role="menu">
      {#each items() as it, i (i)}
        {#if it.header}
          <div class="hdr">{it.label}</div>
        {:else}
          <button role="menuitem" class:on={it.on} class:danger={it.danger} onclick={() => { open = false; it.run?.(); }}>
            <span>{it.label}</span>{#if it.hint}<span class="hint">{it.hint}</span>{/if}
          </button>
        {/if}
      {/each}
    </div>
  {/if}
</div>

<style>
  .menu { position: relative; display: flex; }
  .trig { border: 1px solid var(--line2); border-radius: 3px; background: var(--card); padding: 4px 8px; font: 700 10px var(--mono); }
  .trig.open { border-color: var(--text); }
  .trig.hot { background: var(--orange); color: var(--ground); border-color: var(--orange); font-weight: 800; }
  .pop { position: absolute; top: calc(100% + 4px); left: 0; z-index: 70; min-width: 190px; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; padding: 3px; display: flex; flex-direction: column; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55); }
  .pop.right { left: auto; right: 0; }
  .pop button { display: flex; justify-content: space-between; gap: 14px; border: 0; background: transparent; padding: 5px 8px; border-radius: 2px; font: 600 11px var(--mono); text-align: left; }
  .pop button:hover, .pop button:focus-visible { background: var(--line2); }
  .pop button.on { color: var(--orange); }
  .pop button.danger { color: var(--pink); }
  .hint { color: var(--muted); }
  .hdr { padding: 6px 8px 2px; font: 600 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
</style>
