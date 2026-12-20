<script lang="ts" module>
  /**
   * One row of a header menu. `sub` makes it open a submenu (hover, click or →); `sep` draws a rule; `note` is
   * quiet text at the bottom; `header` a small caps label.
   */
  export interface MenuItem { label: string; hint?: string; run?: () => void; on?: boolean; danger?: boolean; header?: boolean; sep?: boolean; note?: boolean; sub?: () => MenuItem[]; title?: string; live?: boolean }
</script>

<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { liveControl } from './live-control.ts';
  let { store, label, items, hot = false, align = 'left', aria, trigger, title, id, onopen }: { store: Store; label: string; items: () => MenuItem[]; hot?: boolean; align?: 'left' | 'right'; aria?: string; trigger?: Snippet; title?: string; id?: string; onopen?: () => void } = $props();

  let open = $state(false);
  /** The row whose submenu is open. */
  let sub = $state<number | null>(null);
  let pop = $state<HTMLDivElement>();
  $effect(() => {
    if (!open) { sub = null; return; }
    untrack(() => store.overlay++);
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.menu')) open = false; };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (sub !== null) sub = null; else open = false;
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc, true);
    return () => { store.overlay--; window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', esc, true); };
  });

  const rows = (el: Element | null | undefined) => [...(el?.querySelectorAll<HTMLButtonElement>(':scope > button[role="menuitem"], :scope > .item > button[role="menuitem"]') ?? [])];
  function openSub(i: number, focus = false) {
    sub = i;
    if (focus) queueMicrotask(() => rows(pop?.querySelector('.flyout'))[0]?.focus());
  }
  /** ↑↓ move, → opens a submenu, ← closes it. */
  function onkey(e: KeyboardEvent, i: number | null, it: MenuItem) {
    const box = (e.currentTarget as HTMLElement).closest('[role="menu"]');
    const list = rows(box);
    const at = list.indexOf(e.currentTarget as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list[(at + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus(); }
    else if (e.key === 'ArrowRight' && it.sub && i !== null) { e.preventDefault(); openSub(i, true); }
    else if (e.key === 'ArrowLeft' && i === null && sub !== null) { e.preventDefault(); const back = pop?.querySelector<HTMLButtonElement>('button.subopen'); sub = null; back?.focus(); }
  }
  function pick(it: MenuItem, i: number | null) {
    if (it.live && store.renderBlocks()) return;
    if (it.sub && i !== null) { openSub(i, true); return; }
    open = false;
    it.run?.();
  }
  const subItems = $derived(open && sub !== null ? (items()[sub]?.sub?.() ?? []) : []);
</script>

<div class="menu" data-menu={id}>
  <button class="trig" class:hot class:open aria-haspopup="menu" aria-expanded={open} aria-label={aria} {title} onclick={() => { open = !open; if (open) onopen?.(); }}>{#if trigger}{@render trigger()}{:else}{label}{/if} ▾</button>
  {#if open}
    <div class="pop" class:right={align === 'right'} role="menu" bind:this={pop}>
      {#each items() as it, i (i)}
        {#if it.header}
          <div class="hdr">{it.label}</div>
        {:else if it.sep}
          <div class="sep" role="separator"></div>
        {:else if it.note}
          <div class="note">{it.label}</div>
        {:else}
          <div class="item">
          <button role="menuitem" class:on={it.on} class:danger={it.danger} class:subopen={sub === i} aria-haspopup={it.sub ? 'menu' : undefined} aria-expanded={it.sub ? sub === i : undefined} {...liveControl(store, it.title, !!it.live)}
            onpointerenter={() => { if (it.sub) sub = i; else if (sub !== null) sub = null; }}
            onkeydown={(e) => onkey(e, i, it)} onclick={() => pick(it, i)}>
            <span>{it.label}</span>{#if it.sub}<span class="hint">▸</span>{:else if it.hint}<span class="hint">{it.hint}</span>{/if}
          </button>
        {#if it.sub && sub === i}
          <!-- The submenu sits beside its row: to the left when the menu hangs from the right edge. -->
          <div class="pop flyout" class:left={align === 'right'} role="menu" aria-label={it.label} data-submenu={it.label}>
            {#each subItems as s, j (j)}
              {#if s.header}<div class="hdr">{s.label}</div>
              {:else if s.sep}<div class="sep" role="separator"></div>
              {:else if s.note}<div class="note">{s.label}</div>
              {:else}
                <button role="menuitem" class:on={s.on} class:danger={s.danger} {...liveControl(store, s.title, !!s.live)}
                  onkeydown={(e) => onkey(e, null, s)} onclick={() => pick(s, null)}>
                  <span>{s.label}</span>{#if s.hint}<span class="hint">{s.hint}</span>{/if}
                </button>
              {/if}
            {/each}
          </div>
        {/if}
          </div>
        {/if}
      {/each}
    </div>
  {/if}
</div>

<style>
  .menu { position: relative; display: flex; }
  .trig { border: 1px solid var(--line2); border-radius: 3px; background: var(--card); padding: 4px 8px; font: 700 10px var(--mono); display: flex; align-items: center; gap: 5px; white-space: nowrap; }
  .trig.open { border-color: var(--text); }
  .trig.hot { background: var(--orange); color: var(--ground); border-color: var(--orange); font-weight: 800; }
  .pop { position: absolute; top: calc(100% + 4px); left: 0; z-index: 70; min-width: 190px; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; padding: 3px; display: flex; flex-direction: column; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55); }
  .pop.right { left: auto; right: 0; }
  .item { position: relative; display: flex; flex-direction: column; }
  .flyout { top: -4px; left: calc(100% + 3px); min-width: 210px; }
  .flyout.left { left: auto; right: calc(100% + 3px); }
  .pop button { display: flex; justify-content: space-between; gap: 14px; border: 0; background: transparent; padding: 5px 8px; border-radius: 2px; font: 600 11px var(--mono); text-align: left; white-space: nowrap; }
  .pop button:hover, .pop button:focus-visible, .pop button.subopen { background: var(--line2); }
  .pop button.on { color: var(--orange); }
  .pop button.danger { color: var(--pink); }
  .hint { color: var(--muted); }
  .hdr { padding: 6px 8px 2px; font: 600 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 260px; }
  .sep { height: 1px; background: var(--line2); margin: 3px 4px; }
  .note { padding: 6px 8px 4px; font: 600 9px var(--mono); letter-spacing: 0.06em; color: var(--muted); }
</style>
