<script lang="ts" generics="T">
  /**
   * A row of tabs that never hides one off the edge: the tabs that fit show in order, the rest go into a "▾ N" menu
   * at the end. When the chosen tab is one of the hidden ones the menu button carries its name, lit. The caller draws
   * each tab (`tab`) and the menu button (`more`), so both keep the caller's look.
   *
   * Hidden tabs stay in the page, out of the flow and invisible (inert), so their widths can still be measured.
   */
  import type { Snippet } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { openMenu } from './gesture.ts';

  let { store, items, key, label, on, pick, title = '', tab, more, gap = 0, pad = 0, role = undefined, ariaLabel = undefined, onwheel = undefined }: {
    store: Store;
    items: readonly T[];
    key: (x: T) => string;
    label: (x: T) => string;
    on: (x: T) => boolean;
    pick: (x: T) => void;
    /** The menu's title. */
    title?: string;
    tab: Snippet<[T]>;
    /** The menu button: how many are hidden, the chosen one when it is hidden, and the click that opens the menu. */
    more: Snippet<[number, T | null, (e: MouseEvent) => void]>;
    /** Space between tabs and at the ends, px (the caller's styles don't reach this element). */
    gap?: number;
    pad?: number;
    role?: string;
    ariaLabel?: string;
    onwheel?: (e: WheelEvent) => void;
  } = $props();

  let box = $state<HTMLElement>();
  let fit = $state(Infinity);
  const its: HTMLElement[] = $state([]);
  let moreEl = $state<HTMLElement>();

  function measure() {
    if (!box) return;
    const avail = box.clientWidth - 2 * pad;
    const gap = parseFloat(getComputedStyle(box).columnGap) || 0;
    const ws = its.slice(0, items.length).map((e) => e?.offsetWidth ?? 0);
    const total = ws.reduce((a, w) => a + w, 0) + gap * Math.max(0, ws.length - 1);
    if (total <= avail) { fit = Infinity; return; }
    const room = avail - (moreEl?.offsetWidth ?? 40) - gap;
    let used = 0, n = 0;
    for (const w of ws) { if (used + w > room) break; used += w + gap; n++; }
    fit = n;
  }

  $effect(() => {
    if (!box) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(box);
    return () => ro.disconnect();
  });
  // New or renamed tabs: measure again once they are drawn.
  $effect(() => { void items.map(label).join('|'); queueMicrotask(measure); });

  const hidden = $derived(fit === Infinity ? [] : items.slice(fit));
  const chosenHidden = $derived(hidden.find(on) ?? null);
  function open(e: MouseEvent) {
    openMenu(store, e, title, hidden.map((x) => ({ label: label(x), on: on(x), run: () => pick(x) })));
  }
</script>

<span class="strip" style:gap={`${gap}px`} style:padding={`0 ${pad}px`} bind:this={box} {role} aria-label={ariaLabel} {onwheel}>
  {#each items as x, i (key(x))}
    <span class="it" class:gone={i >= fit} inert={i >= fit} bind:this={its[i]}>{@render tab(x)}</span>
  {/each}
  <span class="it" class:gone={!hidden.length} inert={!hidden.length} bind:this={moreEl} data-tab-more>{@render more(hidden.length || 1, chosenHidden, open)}</span>
</span>

<style>
  .strip { flex: 1 1 auto; display: flex; align-items: center; min-width: 0; overflow: hidden; position: relative; }
  .it { display: flex; flex-shrink: 0; }
  .gone { position: absolute; visibility: hidden; pointer-events: none; left: 0; top: 0; }
</style>
