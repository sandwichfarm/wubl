<script lang="ts">
  // One in-chat action (chat-actions/): a card while it waits for the musician, one line once it is settled, its saved
  // summary when what it was about is gone. Every action type looks the same here; the type says what is shown and
  // what its buttons do.
  import type { Store } from '../state.svelte.ts';
  import { actionType, unknownView, type ChatActionRef } from '../chat-actions/index.ts';

  let { store, action }: { store: Store; action: ChatActionRef } = $props();
  const t = $derived(actionType(action.type));
  const v = $derived(t ? t.view(store, action) : unknownView(action));
  let err = $state('');
  let pending = $state('');
  let open = $state(false);

  async function press(id: string) {
    if (!t || pending) return;
    err = ''; pending = id;
    try { await t.press(store, action, id); } catch (e) { err = e instanceof Error ? e.message : String(e); }
    pending = '';
  }
</script>

{#snippet opts()}
  {#if t?.option && v.options?.length}
    <div class="opts">
      {#each v.options as o (o.id)}<label title={o.hint}><input type="checkbox" checked={o.on} data-action-option={o.id} onchange={(e) => t.option?.(store, action, o.id, e.currentTarget.checked)} /> {o.label}</label>{/each}
    </div>
  {/if}
{/snippet}

<div class="act {v.state}" class:ok={v.tone === 'ok'} class:warn={v.tone === 'warn'} class:bad={v.tone === 'bad'} data-chat-action={action.type} data-action-ref={action.ref} data-action-state={v.state}>
  {#if v.state === 'open'}
    <div class="hd"><span class="dot" aria-hidden="true"></span>{v.kind}<span class="sp"></span>{#if t?.reveal && v.reveal}<button class="lnk" data-action-reveal onclick={() => t.reveal?.(store, action)}>{v.reveal} ›</button>{/if}</div>
    <b class="h2">{v.headline}</b>
    {#each v.lines as l (l)}<p class="ln">{l}</p>{/each}
    {#if v.detail}<details class="dt"><summary>{v.detail.label}</summary><pre>{v.detail.text}</pre></details>{/if}
    <div class="row">
      {#each v.buttons as b (b.id)}<button class="btn" class:wh={b.primary} title={b.hint} disabled={!!pending} data-action-button={b.id} onclick={() => press(b.id)}>{pending === b.id ? '…' : b.label}</button>{/each}
    </div>
  {:else}
    <div class="one" title={v.kind}>
      <span class="st" aria-hidden="true">{v.state === 'gone' ? '–' : v.tone === 'bad' ? '!' : v.tone === 'warn' ? '×' : '✓'}</span>
      <span class="tx"><b>{v.headline}</b>{#if v.outcome}{' · '}<span class="oc" data-action-outcome>{v.outcome}</span>{/if}{#if v.state === 'gone' && v.lines.length}{' · '}{v.lines[0]}{/if}</span>
      {#if v.state !== 'gone'}<button class="lnk" aria-expanded={open} data-action-more onclick={() => (open = !open)}>{open ? 'LESS' : 'MORE'}</button>{/if}
    </div>
    {#if open && v.state !== 'gone'}
      <div class="more">
        <span class="kd">{v.kind}</span>
        {#each v.lines as l (l)}<p class="ln">{l}</p>{/each}
        {#if v.detail}<details class="dt"><summary>{v.detail.label}</summary><pre>{v.detail.text}</pre></details>{/if}
        {#if !v.optionsInView}{@render opts()}{/if}
        {#if t?.reveal && v.reveal}<button class="lnk" data-action-reveal onclick={() => t.reveal?.(store, action)}>{v.reveal} ›</button>{/if}
      </div>
    {/if}
  {/if}
  {#if v.state === 'open' || (v.state === 'settled' && v.optionsInView)}{@render opts()}{/if}
  {#if err}<p class="err">{err}</p>{/if}
</div>

<style>
  .act { margin: 4px 0; border: 1px solid var(--line2); border-radius: 4px; background: var(--card); padding: 7px 8px; display: flex; flex-direction: column; gap: 5px; font: 10.5px var(--mono); color: var(--text); }
  .act.open { border-color: var(--yellow, #e5a50a); }
  .act.settled, .act.gone { padding: 4px 8px; gap: 3px; background: none; }
  .act.gone { opacity: 0.6; }
  .hd { display: flex; align-items: center; gap: 6px; font: 700 9.5px var(--mono); letter-spacing: 0.05em; color: var(--soft); }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--yellow, #e5a50a); flex: none; }
  .sp { flex: 1; }
  .h2 { font: 700 12px var(--sans); }
  .ln { margin: 0; color: var(--soft); font-size: 10px; line-height: 1.4; overflow-wrap: anywhere; }
  .dt summary { cursor: pointer; color: var(--muted); font: 700 9px var(--mono); letter-spacing: 0.05em; }
  .dt pre { margin: 4px 0 0; padding: 5px; background: var(--ground); border-radius: 3px; white-space: pre-wrap; overflow-wrap: anywhere; font: 10px var(--mono); color: var(--soft); max-height: 140px; overflow: auto; }
  .row { display: flex; gap: 6px; flex-wrap: wrap; }
  .btn { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); font: 700 9.5px var(--mono); letter-spacing: 0.05em; color: var(--soft); cursor: pointer; }
  .btn.wh { background: var(--text); border-color: var(--text); color: var(--ground); }
  .btn:disabled { opacity: 0.45; cursor: default; }
  .one { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
  .more .lnk { align-self: flex-start; }
  .st { width: 10px; text-align: center; font-weight: 700; color: var(--muted); flex: none; }
  .ok .st { color: var(--green); }
  .warn .st { color: var(--yellow, #e5a50a); }
  .bad .st { color: var(--red, #e5484d); }
  .kd { font: 700 9px var(--mono); letter-spacing: 0.05em; color: var(--muted); flex: none; }
  .tx { flex: 1; min-width: 0; overflow-wrap: anywhere; line-height: 1.4; color: var(--soft); }
  .oc { color: var(--text); font-weight: 600; }
  .tx b { color: var(--text); font-weight: 600; }
  .ok .oc { color: var(--green); }
  .bad .oc { color: var(--red, #e5484d); }
  .lnk { background: none; border: 0; padding: 0; color: var(--muted); font: 700 9px var(--mono); letter-spacing: 0.05em; cursor: pointer; flex: none; }
  .lnk:hover { color: var(--text); }
  .more { display: flex; flex-direction: column; gap: 4px; padding-left: 16px; }
  .opts { display: flex; gap: 10px; flex-wrap: wrap; color: var(--soft); font-size: 10px; }
  .settled > .opts { padding-left: 16px; }
  .opts label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
  .opts input { margin: 0; accent-color: var(--text); }
  .err { margin: 0; color: var(--red, #e5484d); font-size: 10px; }
</style>
