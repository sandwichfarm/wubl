<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  import { noteName } from '../music/theory.ts';

  /**
   * A module's latest performance report (protocol 0.6, LI-001 §13.2): what it inferred, adjusted, played although
   * its player could not, or was limited in, while playing, rendering or being checked. Newest last. Inferred
   * entries are counted, and listed only on request (click their count), as the agent gets them.
   */
  let { store, id, max = 40 }: { store: Store; id: string; max?: number } = $props();
  let inferred = $state(false);
  const r = $derived(store.reportOf(id));
  const rows = $derived(r ? r.entries.filter((e) => inferred || e.kind !== 'inferred').slice(-max) : []);
  const FROM = { play: 'PLAYING', render: 'RENDER', check: 'CHECK' } as const;
  const where = (e: { bar?: number; beat?: number }) => (e.bar === undefined ? '—' : `${e.bar}.${String(e.beat ?? 1).replace(/\.0+$/, '')}`);
</script>

<div class="reports" data-reports={id}>
  <div class="head">
    <span class="title">REPORT</span>
    {#if r}
      <span class="from">{FROM[r.source]}</span>
      {#each ['infeasible', 'limited', 'adjusted'] as const as k (k)}
        {#if r.summary[k]}<span class="count {k}">{r.summary[k]} {k.toUpperCase()}</span>{/if}
      {/each}
      {#if r.summary.inferred}
        <button class="count inferred" class:on={inferred} data-show-inferred title={inferred ? 'Hide the inferred entries' : 'List the inferred entries too'} onclick={() => (inferred = !inferred)}>{r.summary.inferred} INFERRED {inferred ? '▾' : '▸'}</button>
      {/if}
    {/if}
  </div>
  {#if !r || rows.length === 0}
    <div class="empty">{r ? (r.summary.inferred ? 'only inferred entries: nothing it could not play' : 'nothing to report') : 'nothing reported yet: play it, render, or check a clip'}</div>
  {:else}
    <ol class="list">
      {#each rows as e, i (i)}
        <li class="row {e.kind}" data-kind={e.kind}>
          <span class="kind">{e.kind.toUpperCase()}</span>
          <span class="at">{where(e)}</span>
          <span class="detail">{#if e.note !== undefined}<b>{noteName(e.note)}</b>{/if}<span>{e.detail}</span>{#if e.mode}<i>· {e.mode}</i>{/if}{#if e.suggestion}<i>→ {e.suggestion}</i>{/if}</span>
        </li>
      {/each}
    </ol>
  {/if}
</div>

<style>
  .reports { display: flex; flex-direction: column; min-height: 0; background: var(--panel); font: 11px/1.35 var(--mono); color: var(--soft); }
  .head { display: flex; align-items: center; gap: 8px; padding: 4px 8px; border-bottom: 1px solid var(--line2); flex-shrink: 0; flex-wrap: wrap; }
  .title { font-weight: 700; letter-spacing: 0.08em; color: var(--text); }
  .from { color: var(--muted); letter-spacing: 0.08em; }
  .count { font-weight: 700; letter-spacing: 0.04em; }
  .empty { padding: 6px 8px; color: var(--muted); }
  .list { list-style: none; margin: 0; padding: 2px 0; overflow-y: auto; max-height: 168px; }
  .row { display: grid; grid-template-columns: 84px 44px 1fr; gap: 6px; padding: 1px 8px; }
  .kind { font-weight: 700; letter-spacing: 0.04em; }
  .at { color: var(--muted); text-align: right; }
  .detail { color: var(--text); overflow-wrap: anywhere; display: flex; flex-wrap: wrap; column-gap: 0.6em; }
  .detail b { color: var(--white); }
  .detail i { font-style: normal; color: var(--muted); }
  button.count { background: none; border: 0; padding: 0; font: inherit; font-weight: 700; letter-spacing: 0.04em; cursor: pointer; }
  button.count:hover, button.count.on { color: var(--text); }
  .infeasible .kind, .count.infeasible { color: var(--pink); }
  .limited .kind, .count.limited { color: var(--orange); }
  .adjusted .kind, .count.adjusted { color: var(--blue); }
  .inferred .kind, .count.inferred { color: var(--muted); }
  .row.inferred .detail { color: var(--soft); }
</style>
