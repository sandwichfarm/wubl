<script lang="ts">
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { ago } from '../history-view.ts';
  import { historyUi } from './history-ui.svelte.ts';

  let { store }: { store: Store } = $props();
  let now = $state(Date.now());
  let list: HTMLDivElement | undefined = $state();

  $effect(() => {
    if (!historyUi.open) return;
    untrack(() => store.overlay++);
    now = Date.now();
    const tick = setInterval(() => (now = Date.now()), 1000);
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.histwrap, [data-history-open]')) historyUi.open = false; };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); historyUi.open = false; } };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc, true);
    // Show the current point.
    queueMicrotask(() => list?.querySelector('.now')?.scrollIntoView({ block: 'nearest' }));
    return () => { clearInterval(tick); store.overlay--; window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', esc, true); };
  });

  const rows = $derived(store.history);
  const steps = $derived(rows.length);
  const atStart = $derived(store.undoCount === 0);
</script>

<div class="histwrap">
  <button class="btn" class:open={historyUi.open} data-history-toggle aria-expanded={historyUi.open} title="History (⌘⇧H)" aria-label="History" onclick={() => (historyUi.open = !historyUi.open)}><span class="hw">HISTORY</span><span class="hi" aria-hidden="true">◷</span></button>
  {#if historyUi.open}
    <div class="pop" role="dialog" aria-label="History" data-history>
      <div class="head"><span>HISTORY · {steps} STEP{steps === 1 ? '' : 'S'}</span><span class="k">⌘⇧H</span></div>
      <div class="list" bind:this={list}>
        <button class="row open" class:now={atStart} data-row="0" onclick={() => store.goto(0)}>
          <span class="who">OPEN</span><span class="lbl">{store.project.name || 'song'}</span><span class="age">{atStart ? '◀ NOW' : 'start'}</span>
        </button>
        {#each rows as r (r.index)}
          <button class="row {r.state}" class:now={r.state === 'current'} data-row={r.index + 1} onclick={() => store.goto(r.index + 1)}>
            <span class="who" class:agent={r.actor === 'agent'}>{r.actor === 'agent' ? 'AGENT' : 'YOU'}</span>
            <span class="lbl">{r.label}</span>
            <span class="age">{r.state === 'current' ? '◀ NOW' : r.state === 'future' ? 'redo' : ago(r.at, now)}</span>
          </button>
        {/each}
      </div>
      <div class="foot">
        <span>click a step to jump there · ⌘Z / ⌘⇧Z one step</span>
        <button class="clear" disabled={!steps} onclick={() => store.clearHistory()}>CLEAR</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .histwrap { position: relative; display: flex; }
  .btn { border: 1px solid var(--line2); border-radius: 3px; background: var(--card); padding: 4px 8px; font: 700 10px var(--mono); }
  .btn.open { border-color: var(--text); }
  .hi { display: none; }
  @media (max-width: 1299px) { .hw { display: none; } .hi { display: inline; } .btn { padding: 4px 6px; } }
  .pop { position: absolute; top: calc(100% + 4px); right: 0; z-index: 70; width: 340px; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; display: flex; flex-direction: column; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55); font-family: var(--mono); white-space: nowrap; }
  .head { display: flex; justify-content: space-between; padding: 8px 10px 5px; font-size: 9px; font-weight: 700; letter-spacing: 0.12em; color: var(--muted); }
  .k { letter-spacing: 0; }
  .list { max-height: 420px; overflow: auto; padding: 0 3px; display: flex; flex-direction: column; }
  .row { display: flex; align-items: center; gap: 8px; border: 0; border-radius: 2px; background: transparent; padding: 4px 7px; font: 600 11px var(--mono); color: var(--text); text-align: left; min-height: 24px; }
  .row:hover, .row:focus-visible { background: var(--line2); }
  .row.now { background: #1C1C22; }
  .who { flex-shrink: 0; width: 40px; text-align: center; padding: 1px 0; border: 1px solid var(--line2); border-radius: 2px; font-size: 8px; font-weight: 800; letter-spacing: 0.1em; color: var(--muted); }
  .who.agent { color: var(--green); border-color: color-mix(in srgb, var(--green) 45%, transparent); }
  .lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .now .lbl { color: var(--orange); }
  .age { flex-shrink: 0; color: var(--muted); font-size: 10px; }
  .now .age { color: var(--text); }
  .open .lbl { color: var(--muted); }
  .open.now .lbl { color: var(--orange); }
  .future .lbl, .future .who, .future .age { opacity: 0.45; }
  .foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 4px; padding: 6px 10px 8px; border-top: 1px solid var(--line); font-size: 9.5px; color: var(--muted); white-space: normal; }
  .clear { flex-shrink: 0; border: 1px solid var(--line2); border-radius: 3px; background: var(--panel); padding: 4px 8px; font: 700 10px var(--mono); }
  .clear:disabled { opacity: 0.45; }
</style>
