<script lang="ts">
  // What the agent may do, picked by the musician (agent/guard.ts). Assist names the tracks it may touch.
  import type { Store } from '../state.svelte.ts';
  import { AGENT_MODES, type AgentMode } from '../agent/guard.ts';

  let { store }: { store: Store } = $props();
  const LABEL: Record<AgentMode, [string, string]> = {
    suggest: ['SUGGEST', 'Listens, analyses and recommends; changes nothing'],
    assist: ['ASSIST', 'Changes only the tracks you pick'],
    collaborate: ['COLLAB', 'Works across the project, never on what you locked; each change plays at once and waits for you to accept or reject it'],
    autopilot: ['AUTO', 'Applies changes directly and keeps going: composes, listens back and refines without asking; locks still hold'],
  };
  const locks = $derived((store.project.context?.locks ?? []).length);
</script>

<div class="mode" data-agent-mode data-setting="agent.mode">
  <span class="k">MODE</span>
  {#each AGENT_MODES as m (m)}
    <button class:on={store.agentMode === m} data-mode={m} title={LABEL[m][1]} onclick={() => store.setAgentMode(m)}>{LABEL[m][0]}</button>
  {/each}
  {#if locks}<span class="lk" title="Locked from agents: see BRIEF">🔒 {locks}</span>{/if}
</div>
{#if store.agentMode === 'assist'}
  <div class="scope" data-agent-scope>
    {#each store.project.tracks as t, i (t.id)}
      <button class:on={store.agentScope.includes(t.id)} style:--c={t.color} title="Let the agent change {t.name}" onclick={() => store.toggleAgentScope(t.id)}>{i + 1} {t.name}</button>
    {/each}
  </div>
{/if}

<style>
  .mode, .scope { display: flex; gap: 4px; align-items: center; padding: 6px 10px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
  .k { font: 600 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); margin-right: 4px; }
  button { font: 600 10px var(--mono); letter-spacing: 0.06em; color: var(--soft); background: var(--cell); border: 1px solid var(--line2); border-radius: 3px; padding: 3px 7px; cursor: pointer; }
  button:hover { color: var(--text); }
  .mode button.on { color: #0A0A0C; background: var(--blue); border-color: var(--blue); }
  .mode button[data-mode='suggest'].on { background: var(--green); border-color: var(--green); }
  .mode button[data-mode='autopilot'].on { background: var(--orange); border-color: var(--orange); }
  .scope button { font-size: 9px; padding: 2px 6px; }
  .scope button.on { color: #0A0A0C; background: var(--c); border-color: var(--c); }
  .lk { margin-left: auto; font: 600 10px var(--mono); color: var(--yellow); }
</style>
