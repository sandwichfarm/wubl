<script lang="ts">
  import type { AgentPanel } from '../agent/state.svelte.ts';
  import { memberName, runs, type SubState } from '../agent/delegate.ts';
  import type { Store } from '../state.svelte.ts';
  import { soundApprovalRef } from '../chat-actions/index.ts';
  import ChatAction from './ChatAction.svelte';

  /** A finished task as the `delegate` tool returned it. */
  interface Task { to: string; model: string; task: string; tracks?: number[]; state: SubState; answer?: string; error?: string; commission?: string; steps: number; tools: string[]; seconds: number; color: string }
  interface Row extends Task { waiting: string; live: boolean; stop?: () => void }

  let { store, a, done, result, busy, onsend }: { store: Store; a: AgentPanel; done: boolean; result: unknown; busy: boolean; onsend: (text: string) => void } = $props();

  /** A sound sub-agent's commission, read live: approving it in the chat (or in SAMPLES) clears NEEDS APPROVAL. */
  const job = (id: string | undefined) => { if (!id || !store.sound) return undefined; void store.sound.version; return store.sound.jobs.get(id); };
  const pending = (id: string | undefined) => job(id)?.status === 'awaiting_approval';

  let open = $state<Record<number, boolean>>({});
  let unfold = $state(false);
  let retry = $state(-1);

  const run = $derived.by(() => { void a.version; return done ? null : (runs[0] ?? null); });
  const rows = $derived.by((): Row[] => {
    void a.version;
    if (run) {
      return run.subs.map((s) => ({
        to: s.name, model: s.member.model, task: s.task, tracks: [...s.tracks], state: s.state, answer: s.answer, error: s.error, steps: s.steps, seconds: Math.round(s.ms / 100) / 10, color: s.color, waiting: s.commission && !pending(s.commission) ? '' : s.waiting, live: true, stop: () => s.stop(), ...(s.commission ? { commission: s.commission } : {}),
        // While it runs, the tool names come from its own log.
        tools: s.tools.length ? [...s.tools] : (s.conv?.entries ?? []).filter((e) => e.kind === 'tool').map((e) => (e.kind === 'tool' ? e.name : '')),
      }));
    }
    const tasks = ((result ?? {}) as { tasks?: Task[] }).tasks;
    return Array.isArray(tasks) ? tasks.map((t) => ({ ...t, tools: Array.isArray(t.tools) ? t.tools : [], waiting: pending(t.commission) ? 'needs your approval' : '', live: false })) : [];
  });
  const running = (s: SubState) => s === 'working' || s === 'waiting' || s === 'queued';
  const head = $derived.by(() => {
    const paused = rows.filter((r) => r.state === 'paused').length;
    const forYou = rows.filter((r) => /approval/.test(r.waiting)).length;
    if (paused) return `${paused} PAUSED`;
    if (forYou) return `${forYou} WAITING FOR YOU`;
    return `${rows.length} PARALLEL`;
  });
  const ok = $derived(rows.filter((r) => r.state === 'done').length);
  const secs = $derived(Math.max(0, ...rows.map((r) => r.seconds || 0)));
  const retryable = (s: SubState) => s === 'failed' || s === 'paused' || s === 'stopped';
  const members = $derived.by(() => { void a.version; return a.members; });

  function label(r: Row): { t: string; c: string } {
    if (/approval/.test(r.waiting)) return { t: 'NEEDS APPROVAL', c: 'y' };
    switch (r.state) {
      case 'working': return { t: 'WORKING', c: 'b' };
      case 'waiting': return { t: 'WAITING', c: 'y' };
      case 'paused': return { t: 'PAUSED', c: 'y' };
      case 'done': return { t: 'DONE', c: 'g' };
      case 'failed': return { t: 'FAILED', c: 'p' };
      case 'stopped': return { t: 'STOPPED', c: 'm' };
      default: return { t: 'QUEUED', c: 'm' };
    }
  }
  function meta(r: Row): string {
    if (r.error && !running(r.state)) return r.error;
    if (r.waiting) return r.waiting;
    const bits = [r.steps ? `step ${r.steps}` : '', r.tools.length ? `${r.tools.length} tool${r.tools.length === 1 ? '' : 's'}` : '', !r.live || !running(r.state) ? `${r.seconds} s` : ''];
    return bits.filter(Boolean).join(' · ') || (r.live && running(r.state) ? 'starting…' : '');
  }
  function pickRetry(r: Row, name: string) { retry = -1; onsend(`Retry the task "${r.task}" on ${name}.`); }
</script>

{#snippet row(r: Row, i: number)}
  {@const l = label(r)}
  <div class="sa" data-sub={r.state} style:--c={r.color}>
    <div class="l1"><span class="dot" style:background={r.color}></span><span class="nm">{r.to}</span><span class="md">{r.model}</span><span class="st {l.c}">{l.t}</span></div>
    <div class="task">{r.task}</div>
    <div class="meta">
      <span class="mt" class:er={!!r.error && !running(r.state)}>{meta(r)}</span>
      <span class="r">
        {#if r.live && running(r.state) && r.stop}<button class="x" data-sub-stop onclick={() => r.stop?.()}>STOP</button>{/if}
        {#if !r.live && retryable(r.state) && members.length}<button class="x" data-sub-retry onclick={() => (retry = retry === i ? -1 : i)}>RETRY ▾</button>{/if}
        {#if r.tools.length || r.answer}<button class="x" data-sub-open aria-label="Show steps" onclick={() => (open[i] = !open[i])}>{open[i] ? '▴' : '▾'}</button>{/if}
      </span>
    </div>
    {#if retry === i}
      <div class="menu" data-retry-menu>
        {#each members as m (memberName(m))}<button class="mi" onclick={() => pickRetry(r, memberName(m))}><span class="dot" style:background={m.conn.color}></span>{memberName(m)}<span class="md">{m.model}</span></button>{/each}
      </div>
    {/if}
    <!-- While other sub-agents still work, the approval is here; once the delegation ends it shows in the chat. -->
    {#if r.live && r.commission}{@const ref = job(r.commission) ? soundApprovalRef(job(r.commission)!) : null}{#if ref && pending(r.commission)}<ChatAction {store} action={ref} />{/if}{/if}
    {#if r.live && running(r.state)}<div class="bar"><i style:width="{Math.min(92, 12 + r.steps * 16)}%"></i></div>{/if}
    {#if open[i]}
      <div class="sub" data-sub-steps>
        {#each r.tools as t, k (k)}<div class="tl"><b>✓</b> {t}</div>{/each}
        {#if r.answer}<div class="ans">{r.answer}</div>{/if}
      </div>
    {/if}
  </div>
{/snippet}

<div class="dg" data-delegation data-delegation-done={done ? '' : undefined}>
  {#if !done}
    <div class="dh"><span>⑂ DELEGATED · {head}</span>{#if run && !run.done}<button class="x r" data-stop-all onclick={() => run?.stopAll()}>STOP ALL</button>{/if}</div>
    {#each rows as r, i (i)}{@render row(r, i)}{/each}
  {:else}
    <button class="dh fold" onclick={() => (unfold = !unfold)}>
      <span>⑂ {ok} OF {rows.length} DONE · {secs}s</span><span class="r">{unfold ? '▴' : '▾'}</span>
    </button>
    {#if unfold}
      {#each rows as r, i (i)}{@render row(r, i)}{/each}
    {:else}
      <div class="sum">
        {#each rows as r, i (i)}<span class="dot" style:background={r.color} title={r.state}></span>{/each}
        <span class="ts">{rows.map((r) => r.task.split(/[\s:,]/)[0]?.toLowerCase()).join(' · ')}</span>
      </div>
      {#if rows.some((r) => retryable(r.state)) && !busy}
        {#each rows as r, i (i)}{#if retryable(r.state)}{@render row(r, i)}{/if}{/each}
      {/if}
    {/if}
  {/if}
</div>

<style>
  .dg { border: 1px solid var(--line2); border-radius: 3px; background: #0b0b0e; font-family: var(--mono); }
  .dh { display: flex; align-items: center; gap: 6px; width: 100%; padding: 4px 6px; border: 0; border-bottom: 1px solid var(--line); background: none; font: 700 8.5px var(--mono); letter-spacing: 0.1em; color: var(--muted); text-align: left; }
  .dh.fold { cursor: pointer; }
  .r { margin-left: auto; display: flex; gap: 4px; }
  .sa { position: relative; padding: 5px 6px 5px 8px; border-bottom: 1px solid var(--line); border-left: 2px solid var(--c, var(--line2)); }
  .sa:last-child { border-bottom: 0; }
  .l1 { display: flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 700; color: var(--text); min-width: 0; }
  .nm { white-space: nowrap; }
  .md { color: var(--muted); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .st { margin-left: auto; font: 700 8px var(--mono); letter-spacing: 0.08em; white-space: nowrap; }
  .st.b { color: var(--blue); } .st.y { color: var(--yellow); } .st.g { color: var(--green); } .st.p { color: var(--pink); } .st.m { color: var(--muted); }
  .task { font: 11px/1.35 var(--sans); color: #d6d6de; margin-top: 2px; }
  .meta { display: flex; gap: 8px; color: var(--muted); font-size: 9px; margin-top: 3px; align-items: center; }
  .mt { overflow: hidden; text-overflow: ellipsis; }
  .mt.er { color: var(--pink); }
  .x { color: var(--soft); border: 1px solid var(--line2); border-radius: 2px; padding: 0 4px; font: 700 8.5px var(--mono); background: none; letter-spacing: 0.05em; cursor: pointer; }
  .bar { height: 2px; background: var(--line2); margin-top: 4px; }
  .bar i { display: block; height: 2px; background: var(--c); transition: width 0.3s; }
  .sub { margin-top: 4px; display: flex; flex-direction: column; gap: 3px; }
  .tl { border-left: 2px solid var(--c); padding: 2px 6px; font-size: 10px; color: var(--soft); background: #0e0e12; }
  .tl b { color: var(--c); }
  .ans { font: 11px/1.35 var(--sans); color: #d6d6de; }
  .sum { display: flex; align-items: center; gap: 4px; padding: 5px 6px; font-size: 9.5px; color: var(--muted); }
  .ts { margin-left: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; display: inline-block; }
  .menu { position: absolute; right: 6px; top: calc(100% - 4px); z-index: 4; display: flex; flex-direction: column; background: var(--card); border: 1px solid var(--line2); border-radius: 3px; padding: 3px; box-shadow: 0 8px 22px rgba(0, 0, 0, 0.6); }
  .mi { display: flex; align-items: center; gap: 6px; padding: 4px 6px; border: 0; background: none; color: var(--text); font: 600 10px var(--mono); text-align: left; white-space: nowrap; }
  .mi:hover { background: var(--line2); }
</style>
