<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { PaneId, Store } from '../state.svelte.ts';
  import TabStrip from './TabStrip.svelte';

  let { store, id, title, sub = '', color = 'var(--text)', views, active, busy = [], auto = null, onview, onauto, oncollapse, onmax, maxed = false, tools, children }: {
    store: Store; id: PaneId; title: string; sub?: string; color?: string;
    views: readonly (readonly [string, string])[]; active: string;
    /** Views with something running in them (the agent mid-turn): their tab shows a pulsing dot. */
    busy?: readonly string[];
    /** null: the pane has no AUTO mode. true/false: AUTO on/off. */
    auto?: boolean | null;
    onview: (v: string) => void; onauto?: () => void; oncollapse?: () => void; onmax?: () => void; maxed?: boolean;
    tools?: Snippet; children: Snippet;
  } = $props();

  const focused = $derived(store.focus === id);
</script>

<section class="pane" class:focused aria-label={`${title} pane`} onpointerdowncapture={() => (store.focus = id)}>
  <div class="bar">
    <span class="title" style:color>{title}{#if sub}<span class="sub">{sub}</span>{/if}</span>
    <span class="tabs"><TabStrip {store} items={views} key={(v) => v[0]} label={(v) => v[1]} on={(v) => active === v[0]} pick={(v) => onview(v[0])} title={`${title || 'Pane'} views`} gap={1} pad={4} role="tablist" ariaLabel={`${title} view`}>
      {#snippet tab([v, label])}
        <button role="tab" aria-selected={active === v} class:on={active === v} onclick={() => onview(v)}>{label}{#if busy.includes(v)}<span class="busy" data-tab-busy={v} title="Working"></span>{/if}</button>
      {/snippet}
      {#snippet more(n, chosen, open)}
        <button class="more" class:on={!!chosen} title="More views" aria-label={`${n} more views`} onclick={open}>{chosen ? chosen[1] : ''} ▾{chosen ? '' : ` ${n}`}{#if views.slice(-n).some(([v]) => busy.includes(v))}<span class="busy"></span>{/if}</button>
      {/snippet}
    </TabStrip></span>
    {#if tools}<span class="tools">{@render tools()}</span>{/if}
    <span class="ctl">
      {#if auto !== null}
        <button class="pin" class:pinned={!auto} title={auto ? 'AUTO: follows the selection. Click to pin this view.' : 'Pinned. Click for AUTO.'} onclick={() => onauto?.()}>{auto ? '○ AUTO' : '● PIN'}</button>
      {/if}
      {#if onmax}<button aria-label={maxed ? 'Restore pane' : 'Maximise pane'} title={maxed ? 'Restore (ESC)' : 'Maximise'} onclick={onmax}>{maxed ? '⤡' : '⤢'}</button>{/if}
      {#if oncollapse}<button aria-label="Collapse pane" title="Collapse" onclick={oncollapse}>—</button>{/if}
    </span>
  </div>
  <div class="body">{@render children()}</div>
</section>

<style>
  .pane { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--ground); }
  .bar { height: 24px; flex-shrink: 0; display: flex; align-items: stretch; background: var(--panel); border-bottom: 1px solid var(--line); white-space: nowrap; overflow: hidden; font-family: var(--mono); }
  .focused .bar { box-shadow: inset 0 2px 0 var(--orange); }
  .title { display: flex; align-items: center; gap: 6px; padding: 0 8px; font-family: var(--sans); font-weight: 700; font-size: 12px; }
  .sub { font-family: var(--mono); font-weight: 400; font-size: 9.5px; color: var(--muted); }
  /* Tabs that don't fit go into a ▾ menu (TabStrip) instead of off the edge (SAMPLES was unreachable). */
  .tabs { display: flex; align-items: center; min-width: 0; flex: 1 1 auto; }
  .tabs button { border: 0; border-radius: 2px; padding: 2px 6px; background: transparent; color: var(--muted); font: 700 9.5px var(--mono); letter-spacing: 0.06em; }
  .tabs button.on { background: var(--text); color: var(--ground); }
  .tabs .busy { display: inline-block; width: 5px; height: 5px; margin-left: 4px; vertical-align: 1px; border-radius: 50%; background: var(--orange); animation: busy 1s ease-in-out infinite; }
  @keyframes busy { 50% { transform: scale(0.5); opacity: 0.4; } }
  @media (prefers-reduced-motion: reduce) { .tabs .busy { animation: none; } }
  .tools { display: flex; align-items: center; gap: 2px; padding: 0 4px; overflow: hidden; }
  .ctl { margin-left: auto; flex-shrink: 0; display: flex; align-items: center; gap: 1px; padding: 0 4px; }
  .ctl button { border: 0; background: transparent; color: var(--muted); padding: 2px 5px; font: 800 10px var(--mono); }
  .ctl button.pinned { color: var(--text); }
  .body { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; overflow: hidden; }
</style>
