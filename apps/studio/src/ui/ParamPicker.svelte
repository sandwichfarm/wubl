<script lang="ts">
  import { tick } from 'svelte';
  import { autoLane } from '../arrange.ts';
  import type { AutoSel, Store } from '../state.svelte.ts';
  import { paramLabel } from './param-label.ts';

  /**
   * The automation lane picker: a filterable list of every param a track's modules declare, the automated ones
   * floated to the top and marked. Click a row: this lane draws that param (or, opened from +, a lane is added for
   * it). The eye on each row shows or hides that param as a lane of its own, so lanes can sit side by side.
   * Drawn fixed, anchored to the button that opened it, so the timeline's scrolling and clipping never cut it.
   */
  let { store, track, lane, anchor, onclose }: { store: Store; track: number; lane: AutoSel | null; anchor: DOMRect; onclose: () => void } = $props();

  let el: HTMLDivElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  let q = $state('');
  let cur = $state(0);
  let pos = $state({ x: 0, y: 0 });

  const t = $derived(store.project.tracks[track]);
  const arr = $derived(store.arrangement);
  type Row = AutoSel & { module: string; name: string; pts: number; shown: boolean; here: boolean; missing?: boolean };
  const rows = $derived.by(() => {
    const list = store.automatable(track, true);
    const all: Row[] = list.map((o) => ({
      device: o.device, param: o.param, module: o.module, name: paramLabel(list, o),
      pts: autoLane(arr, o.device, o.param)?.points.length ?? 0,
      shown: store.laneShown(track, o),
      here: !!lane && lane.device === o.device && lane.param === o.param,
    }));
    if (lane && !all.some((r) => r.here)) all.unshift({ ...lane, module: '?', name: lane.param, pts: autoLane(arr, lane.device, lane.param)?.points.length ?? 0, shown: true, here: true, missing: true });
    return all;
  });
  const words = $derived(q.toLowerCase().split(/\s+/).filter(Boolean));
  const match = (r: Row) => words.every((w) => `${r.module} ${r.name} ${r.param}`.toLowerCase().includes(w));
  const automated = $derived(rows.filter((r) => r.pts > 0 && match(r)));
  const rest = $derived(rows.filter((r) => r.pts === 0 && match(r)));
  const flat = $derived([...automated, ...rest]);
  const nAutomated = $derived(rows.filter((r) => r.pts > 0).length);
  const allOn = $derived(store.allAutomatedShown(track));

  $effect(() => { void q; cur = 0; });

  function pick(r: Row) {
    if (lane) store.swapAutoLane(track, lane, r);
    else if (!r.shown) store.showAutomation(track, true, r);
    onclose();
  }

  // Below the button, flipped above or nudged left to stay on screen; the filter takes the keys.
  $effect(() => {
    const a = anchor;
    pos = { x: a.left, y: a.bottom + 2 };
    void tick().then(() => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      const W = window.innerWidth;
      const H = window.innerHeight;
      pos = {
        x: Math.max(4, Math.min(a.left, W - 4 - r.width)),
        y: a.bottom + 2 + r.height > H - 4 ? Math.max(4, a.top - 2 - r.height) : a.bottom + 2,
      };
      input?.focus();
    });
  });

  $effect(() => {
    const down = (e: PointerEvent) => { if (!el?.contains(e.target as Node) && !(e.target as Element | null)?.closest?.('[data-auto-pick], [data-auto-add]')) onclose(); };
    const gone = () => onclose();
    const wheel = (e: WheelEvent) => { if (!el?.contains(e.target as Node)) onclose(); };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('resize', gone);
    window.addEventListener('blur', gone);
    window.addEventListener('wheel', wheel, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('blur', gone);
      window.removeEventListener('wheel', wheel);
    };
  });

  function key(e: KeyboardEvent) {
    // Every key stays in the picker: none of them reach the studio's shortcuts (⌫ would delete a point).
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); onclose(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!flat.length) return;
      cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length;
      void tick().then(() => el?.querySelector('.row.cur')?.scrollIntoView({ block: 'nearest' }));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const r = flat[cur];
      if (!r) return;
      if (e.shiftKey) store.toggleAutoLane(track, r);
      else pick(r);
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="pp" bind:this={el} style:left="{pos.x}px" style:top="{pos.y}px" style:--c={t?.color} data-param-picker={track} onkeydown={key} oncontextmenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
  <div class="top">
    <input bind:this={input} bind:value={q} placeholder={`filter ${rows.length} params…`} aria-label={`Filter ${t?.name ?? ''} automation params`} spellcheck="false" autocomplete="off" data-param-filter />
  </div>
  <div class="bulk">
    <span class="lbl">{t?.name} · {nAutomated} automated</span>
    <button disabled={!nAutomated || allOn} title="Show a lane for every automated param on this track" data-show-automated onclick={() => { store.showAutomated(track, true); input?.focus(); }}>SHOW ALL</button>
    <button disabled={!store.lanesOf(track).length} title="Hide every automation lane on this track" data-hide-automated onclick={() => { store.showAutomated(track, false); onclose(); }}>HIDE ALL</button>
  </div>
  <div class="list" role="listbox" aria-label={`${t?.name ?? ''} automation params`}>
    {#if automated.length}<div class="grp">AUTOMATED</div>{/if}
    {#each automated as r, k (r.device + r.param)}
      {@render item(r, k)}
    {/each}
    {#if rest.length}<div class="grp">{automated.length || words.length ? 'NOT AUTOMATED' : 'PARAMS'}</div>{/if}
    {#each rest as r, k (r.device + r.param)}
      {@render item(r, automated.length + k)}
    {/each}
    {#if !flat.length}<div class="none">no param matches “{q}”</div>{/if}
  </div>
  <div class="foot">↑↓ ⏎ {lane ? 'draw here' : 'add lane'} · ⇧⏎ show/hide as its own lane · esc</div>
</div>

{#snippet item(r: Row, k: number)}
  <div class="row" class:cur={cur === k} class:auto={r.pts > 0} class:here={r.here} role="option" aria-selected={r.here} tabindex="-1"
    data-param-row={`${r.module} · ${r.name}`} data-automated={r.pts > 0 ? r.pts : undefined}
    onpointerenter={() => (cur = k)} onclick={() => pick(r)} onkeydown={() => {}}>
    <span class="dot" aria-hidden="true"></span>
    <span class="mod">{r.module}</span>
    <span class="nm">{r.name}</span>
    {#if r.pts > 0}<span class="pts" title={`${r.pts} automation point${r.pts > 1 ? 's' : ''}`}>{r.pts} pt{r.pts > 1 ? 's' : ''}</span>{/if}
    <button class="eye" class:on={r.shown} aria-pressed={r.shown} aria-label={`${r.shown ? 'Hide' : 'Show'} the ${r.module} ${r.name} lane`}
      title={r.shown ? 'Shown as a lane: click to hide it' : 'Show as a lane of its own, beside the others'} data-param-eye
      onclick={(e) => { e.stopPropagation(); store.toggleAutoLane(track, r); input?.focus(); }}>{r.shown ? '◉' : '○'}</button>
  </div>
{/snippet}

<style>
  .pp { position: fixed; z-index: 60; width: 290px; max-height: min(420px, calc(100vh - 8px)); display: flex; flex-direction: column; background: #121216; border: 1px solid var(--line2); border-top: 2px solid var(--c); border-radius: 3px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6); font-family: var(--mono); font-size: 10px; }
  .top { padding: 6px 6px 4px; }
  .top input { width: 100%; box-sizing: border-box; height: 22px; border: 1px solid var(--line2); border-radius: 2px; background: var(--ground); color: var(--text); font: 700 10.5px var(--mono); padding: 0 6px; outline: none; }
  .top input:focus { border-color: var(--c); }
  .bulk { display: flex; align-items: center; gap: 4px; padding: 0 6px 5px; border-bottom: 1px solid #1C1C22; }
  .bulk .lbl { flex: 1; min-width: 0; color: #6A6A76; font-size: 9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bulk button { height: 16px; border: 0; border-radius: 2px; padding: 0 6px; background: #22222A; color: var(--text); font: 800 8.5px var(--mono); letter-spacing: 0.04em; }
  .bulk button:hover:not(:disabled) { background: var(--c); color: var(--ground); }
  .bulk button:disabled { color: #4A4A55; }
  .list { overflow-y: auto; overscroll-behavior: contain; padding: 2px 0 4px; }
  .grp { padding: 6px 8px 2px; font: 800 8.5px var(--mono); letter-spacing: 0.12em; color: #5A5A66; }
  .row { display: flex; align-items: center; gap: 6px; height: 22px; padding: 0 4px 0 8px; cursor: pointer; color: var(--muted); }
  .row.cur { background: #1E1E25; color: var(--text); }
  .row.here { box-shadow: inset 2px 0 0 var(--text); }
  .row.auto { color: var(--text); }
  .dot { width: 6px; height: 6px; flex-shrink: 0; border-radius: 50%; border: 1px solid #3A3A44; }
  .row.auto .dot { background: var(--c); border-color: var(--c); box-shadow: 0 0 6px var(--c); }
  .mod { flex-shrink: 0; max-width: 84px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #6A6A76; }
  .row.auto .mod { color: var(--c); }
  .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 700; }
  .pts { flex-shrink: 0; padding: 0 4px; border-radius: 2px; background: color-mix(in srgb, var(--c) 22%, transparent); color: var(--c); font: 800 8.5px/14px var(--mono); }
  .eye { flex-shrink: 0; width: 20px; height: 18px; border: 0; border-radius: 2px; padding: 0; background: none; color: #4A4A55; font-size: 11px; }
  .eye:hover { background: #2A2A33; color: var(--text); }
  .eye.on { color: var(--c); }
  .none { padding: 10px 8px; color: #6A6A76; }
  .foot { padding: 4px 8px; border-top: 1px solid #1C1C22; color: #4A4A55; font-size: 8.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
