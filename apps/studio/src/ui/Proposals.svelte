<script lang="ts">
  // COLLABORATE mode: the agent's changes, each one playing already, for the musician to accept or reject (agent/proposals.ts).
  import type { Store } from '../state.svelte.ts';
  import type { Proposal } from '../agent/proposals.ts';

  let { store }: { store: Store } = $props();
  let error = $state('');
  const pending = $derived(store.pendingProposals);
  // This session's proposals: every pending one and the last few decided.
  const shown = $derived([...store.proposals.filter((p) => p.status !== 'pending').slice(-4), ...pending]);
  const tracksOf = (p: Proposal) => p.tracks.map((id) => ({ i: store.project.tracks.findIndex((t) => t.id === id), t: store.project.tracks.find((t) => t.id === id) ?? p.before.tracks.find((t) => t.id === id) }));
  const summary = $derived.by(() => {
    const ids = new Set(pending.flatMap((p) => p.tracks));
    const parts = new Set(pending.flatMap((p) => p.parts));
    const names = store.project.tracks.flatMap((t, i) => (ids.has(t.id) ? [`${i + 1} ${t.name}`] : []));
    return [`${pending.length} change${pending.length === 1 ? '' : 's'} playing, not yet kept`, names.length ? `tracks ${names.join(', ')}` : '', parts.size ? [...parts].join(', ') : ''].filter(Boolean).join(' · ');
  });
  async function reject(ids: number[]): Promise<void> {
    error = (await store.rejectProposals(ids)) ?? '';
  }
  function accept(ids: number[]): void { error = ''; store.acceptProposals(ids); }
  function ab(id: number): void { error = store.toggleAudition(id) ?? ''; }
</script>

{#if shown.length}
  <div class="pr" data-proposals>
    <div class="ph">
      <span>PROPOSALS · {pending.length} PENDING</span>
      {#if store.decisionCount}<button class="lnk" data-proposals-undo title="Take back your last accept or reject" onclick={() => { error = ''; store.undoDecision(); }}>↶ UNDO</button>{/if}
    </div>
    {#if pending.length}<div class="sum" data-proposals-summary>{summary}</div>{/if}
    {#each shown as p (p.id)}
      <div class="row {p.status}" data-proposal={p.id} data-status={p.status} role="listitem" onpointerenter={() => (store.proposalFocus = p.id)} onpointerleave={() => (store.proposalFocus = null)}>
        <div class="l">
          <span class="id">#{p.id}</span><span class="lb" title={`${p.tool} ${JSON.stringify(p.input).slice(0, 300)}`}>{p.label}</span>
          {#each tracksOf(p) as x (x.t?.id)}{#if x.t}<span class="chip" style:--c={x.t.color}>{x.i >= 0 ? x.i + 1 : '–'} {x.t.name}</span>{/if}{/each}
          {#each p.parts as part (part)}<span class="chip part">{part}</span>{/each}
        </div>
        {#if p.status === 'pending'}
          <div class="a">
            <button class="ab" class:on={store.audition?.id === p.id} data-proposal-ab={p.id} title="Hear the project without this change; click again to hear it with" onclick={() => ab(p.id)}>{store.audition?.id === p.id ? 'B ▸ WITHOUT' : 'A/B'}</button>
            <button class="ok" data-proposal-accept={p.id} title="Keep this change" onclick={() => accept([p.id])}>✓ ACCEPT</button>
            <button class="no" data-proposal-reject={p.id} title="Take this change back out" onclick={() => void reject([p.id])}>✕ REJECT</button>
          </div>
        {:else}
          <span class="st">{p.status === 'accepted' ? '✓ KEPT' : '✕ REJECTED'}</span>
        {/if}
      </div>
    {/each}
    {#if error}<div class="err" data-proposals-error>{error}</div>{/if}
    {#if pending.length > 1}
      <div class="all">
        <button class="ok" data-proposals-accept-all onclick={() => accept(pending.map((p) => p.id))}>ACCEPT ALL</button>
        <button class="no" data-proposals-reject-all onclick={() => void reject(pending.map((p) => p.id))}>REJECT ALL</button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .pr { border: 1px solid var(--orange); border-radius: 4px; background: var(--card); margin: 6px 10px; padding: 7px 8px; display: flex; flex-direction: column; gap: 4px; font: 10px var(--mono); }
  .ph { display: flex; justify-content: space-between; align-items: center; font-weight: 700; letter-spacing: 0.06em; color: var(--orange); }
  .sum { color: var(--dim); }
  .row { display: flex; flex-direction: column; gap: 4px; padding: 5px 0; border-top: 1px solid var(--line); }
  .row.accepted, .row.rejected { opacity: 0.6; flex-direction: row; justify-content: space-between; align-items: center; }
  .row.rejected .lb { text-decoration: line-through; }
  .l { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; min-width: 0; }
  .id { color: var(--dim); }
  .lb { color: var(--text); font-weight: 700; }
  .chip { border: 1px solid var(--c, var(--line2)); color: var(--c, var(--dim)); border-radius: 2px; padding: 0 4px; font-size: 9px; }
  .chip.part { --c: var(--dim); }
  .a, .all { display: flex; gap: 3px; }
  button { border: 1px solid var(--line2); border-radius: 3px; background: var(--panel); padding: 3px 7px; font: 700 10px var(--mono); color: var(--text); }
  .ok { border-color: var(--green); color: var(--green); }
  .no { border-color: var(--red, #e5484d); color: var(--red, #e5484d); }
  .ab.on { background: var(--orange); color: var(--ground); border-color: var(--orange); }
  .all { padding-top: 5px; border-top: 1px solid var(--line); }
  .st { font-weight: 700; color: var(--dim); }
  .lnk { border: 0; background: none; color: var(--orange); padding: 0; }
  .err { color: var(--red, #e5484d); }
</style>
