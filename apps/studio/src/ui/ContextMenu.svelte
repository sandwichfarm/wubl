<script lang="ts">
  import { tick } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import type { MenuEntry } from './gesture.ts';
  import { liveControl } from './live-control.ts';

  /** The one right-click menu: opened by `openMenu`, drawn above everything (module frames included). */
  let { store }: { store: Store } = $props();
  let el: HTMLDivElement | undefined = $state();
  let pos = $state({ x: 0, y: 0 });
  let cur = $state(-1);

  const m = $derived(store.ctxMenu);
  const actionable = (it: MenuEntry) => 'row' in it ? it.row.length > 0 : 'run' in it && !!it.run && !it.disabled;
  const close = () => { store.ctxMenu = null; };
  function run(it: MenuEntry) {
    if (!('label' in it) || !('run' in it) || !it.run || it.disabled) return;
    if (it.live && store.renderBlocks()) return;
    close();
    it.run();
  }

  // Up and down visit each row once. Left and right move inside it without committing.
  function focusItem(i: number) {
    const target = el?.querySelector<HTMLElement>(`[data-menu-index="${i}"]`);
    const checked = target?.querySelector<HTMLButtonElement>('button[aria-checked="true"]');
    (checked ?? target?.querySelector('button') ?? target)?.focus();
  }

  function rowKey(e: KeyboardEvent) {
    const choices = Array.from(el?.querySelectorAll<HTMLButtonElement>(`[data-menu-index="${cur}"] button`) ?? []);
    const index = choices.findIndex(button => button === document.activeElement);
    if (index < 0) return false;
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!step && e.key !== 'Enter' && e.key !== ' ') return false;
    e.preventDefault(); e.stopPropagation();
    if (step) choices[(index + step + choices.length) % choices.length]!.focus();
    else choices[index]!.click();
    return true;
  }

  // Place it at the pointer, flipped to stay on screen.
  $effect(() => {
    const menu = m;
    if (!menu) return;
    cur = -1;
    pos = { x: menu.x, y: menu.y };
    void tick().then(() => {
      if (!el || store.ctxMenu !== menu) return;
      const r = el.getBoundingClientRect();
      const W = window.innerWidth;
      const H = window.innerHeight;
      pos = {
        x: menu.x + r.width > W - 4 ? Math.max(4, menu.x - r.width) : menu.x,
        y: menu.y + r.height > H - 4 ? Math.max(4, H - 4 - r.height) : menu.y,
      };
      el.focus();
    });
  });

  // Close on any press outside, ESC, resize, scroll or losing the window. Arrows and ENTER drive it.
  $effect(() => {
    const menu = m;
    if (!menu) return;
    const down = (e: PointerEvent) => { if (!el?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => {
      const items = menu.items;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (rowKey(e)) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        for (let k = 1; k <= items.length; k++) {
          const i = (((cur < 0 && d < 0 ? 0 : cur) + d * k) % items.length + items.length) % items.length;
          if (actionable(items[i]!)) {
            cur = i;
            focusItem(i);
            break;
          }
        }
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); const it = items[cur]; if (it) run(it); return; }
      // Any other key closes it and carries on to the studio.
      if (!['Shift', 'Alt', 'Meta', 'Control'].includes(e.key)) close();
    };
    const gone = () => close();
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', gone);
    window.addEventListener('blur', gone);
    window.addEventListener('wheel', gone, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('blur', gone);
      window.removeEventListener('wheel', gone);
    };
  });
</script>

{#if m}
  <div class="cm" role="menu" tabindex="-1" aria-label={m.title} bind:this={el} style:left="{pos.x}px" style:top="{pos.y}px" data-context-menu>
    <div class="t">{m.title}</div>
    {#each m.items as it, i (i)}
      {#if 'sep' in it}
        <div class="s" role="separator"></div>
      {:else if 'row' in it}
        <div class="row" role="group" aria-label={it.label} data-menu-index={i}>
          <span class="rl">{it.label}</span>
          <span class="chs">
            {#each it.row as c (c.label)}
              <button role="menuitemradio" aria-checked={!!c.on} class:on={c.on} class:sw={!!c.color} style:--sw={c.color} title={c.title ?? c.label}
                aria-label={c.title ?? c.label} onclick={() => { close(); c.run(); }}>{c.color ? '' : c.label}</button>
            {/each}
          </span>
        </div>
      {:else}
        <button role="menuitem" class="i" class:h={cur === i} class:danger={it.danger} class:on={it.on} disabled={it.disabled || !it.run}
          data-menu-index={i} {...liveControl(store, undefined, !!it.live)}
          onpointerenter={() => (cur = i)} onfocus={() => (cur = i)} onclick={() => run(it)}>
          <span>{it.label}</span>{#if it.hint}<span class="k">{it.hint}</span>{/if}
        </button>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .cm { position: fixed; z-index: 1000; min-width: 220px; max-width: 320px; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; padding: 3px; display: flex; flex-direction: column; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6); outline: none; font-family: var(--mono); }
  .t { padding: 6px 8px 4px; font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .i { display: flex; justify-content: space-between; gap: 16px; border: 0; background: transparent; padding: 5px 8px; border-radius: 2px; font: 600 11px var(--mono); text-align: left; color: var(--text); }
  .i.h:not(:disabled) { background: var(--line2); }
  .i:disabled { color: var(--muted); opacity: 0.55; }
  .i.danger { color: var(--pink); }
  .i.on { color: var(--orange); }
  .k { color: var(--muted); }
  .s { height: 1px; background: var(--line2); margin: 3px 4px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 3px 4px 3px 8px; font: 600 11px var(--mono); }
  .chs { display: flex; gap: 2px; }
  .chs button { min-width: 24px; height: 20px; border: 1px solid var(--line2); background: var(--cell); border-radius: 2px; font: 700 10px var(--mono); color: var(--soft); padding: 0 5px; }
  .chs button:hover { border-color: var(--text); }
  .chs button.on { background: var(--text); color: var(--ground); }
  .chs button.sw { min-width: 16px; width: 16px; padding: 0; background: var(--sw); border-color: transparent; }
  .chs button.sw.on { outline: 2px solid var(--text); outline-offset: 1px; }
  .chs button:focus-visible { outline: 2px solid var(--orange); outline-offset: 1px; }
</style>
