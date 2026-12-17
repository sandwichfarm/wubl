<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  import { agentPanel } from '../agent/state.svelte.ts';
  import { BUDGETS, MB, type ConvMeta } from '../agent/conversations.ts';
  import { when } from '../projects.ts';
  import { downloadBlob } from '../persist.ts';
  import { openMenu, SEP } from './gesture.ts';
  import { fileNameOf } from '../agent/conversation-file.ts';

  let { store }: { store: Store } = $props();
  const a = $derived(agentPanel(store));
  let q = $state('');
  let renaming = $state<string | null>(null);
  let storage = $state(false);
  const stop = (e: KeyboardEvent) => e.stopPropagation();

  const size = (b: number): string => (b >= MB ? `${(b / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
  const day = (t: number): number => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const shown = $derived.by(() => {
    void a.version;
    const s = q.trim().toLowerCase();
    return a.shown.filter((m) => !s || m.title.toLowerCase().includes(s) || m.search.includes(s));
  });
  const groups = $derived.by(() => {
    const today = day(Date.now()), yest = today - 86_400_000;
    const out: [string, ConvMeta[]][] = [['PINNED', []], ['TODAY', []], ['YESTERDAY', []], ['EARLIER', []]];
    for (const m of shown) out[m.pinned ? 0 : day(m.updated) >= today ? 1 : day(m.updated) >= yest ? 2 : 3]![1].push(m);
    return out.filter(([, l]) => l.length);
  });
  const budgetBytes = $derived(a.budget === 'auto' ? null : a.budget * MB);
  const projectName = $derived(store.project?.name ?? '');

  function menu(e: MouseEvent, m: ConvMeta) {
    openMenu(store, e, m.title, [
      { label: 'Open', run: () => void a.open(m.id) },
      { label: 'Rename', hint: 'dbl-click', run: () => (renaming = m.id) },
      { label: m.pinned ? 'Unpin' : 'Pin', hint: 'never cleared', on: m.pinned, run: () => void a.pin(m.id, !m.pinned) },
      { label: 'Export as JSON', run: () => void a.exportJson(m.id).then((j) => downloadBlob(new Blob([j], { type: 'application/json' }), fileNameOf(m.title))) },
      SEP,
      { label: 'Delete', danger: true, run: () => void a.remove(m.id) },
    ]);
  }
  let picker: HTMLInputElement;
  async function importPicked(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    const r = await a.importFiles(files);
    store.flash([r.kept ? `imported ${r.kept} conversation${r.kept === 1 ? '' : 's'} into ${projectName || 'this song'}` : '', ...r.failed].filter(Boolean).join(' · ') || 'nothing imported');
  }
  async function exportShown() {
    const { json, count } = await a.exportMany(shown.map((m) => m.id));
    if (!count) { store.flash('no conversations to export'); return; }
    const name = a.scope === 'all' ? 'all' : projectName || 'song';
    downloadBlob(new Blob([json], { type: 'application/json' }), fileNameOf(`${name} conversations`));
    store.flash(`exported ${count} conversation${count === 1 ? '' : 's'}`);
  }
  function rename(e: Event, id: string) { const v = (e.currentTarget as HTMLInputElement).value; renaming = null; void a.rename(id, v); }
</script>

<div class="page" data-conv-page>
  {#if a.cleared}
    <div class="warn" data-cleared>Cleared <b>{a.cleared.count} old conversation{a.cleared.count === 1 ? '' : 's'}</b> ({size(a.cleared.bytes)}) to stay inside the budget. Oldest first; pinned ones are kept. <button class="btn" onclick={() => (a.cleared = null)}>OK</button></div>
  {/if}
  <div class="search"><input placeholder="search conversations" aria-label="Search conversations" bind:value={q} onkeydown={stop} /></div>
  <div class="kv pad"><span class="seg"><button class:on={a.scope === 'project'} data-scope-project onclick={() => (a.scope = 'project')}>THIS PROJECT</button><button class:on={a.scope === 'all'} data-scope-all onclick={() => (a.scope = 'all')}>ALL</button></span><span class="note pn">{a.scope === 'project' ? projectName : ''}</span>
    <span class="seg io"><button data-conv-import title="import conversation files (.json, exported here or from another wubl) into this project" onclick={() => picker.click()}>IMPORT</button><button data-conv-export disabled={!shown.length} title={`download the ${shown.length} conversation${shown.length === 1 ? '' : 's'} listed as one .json file`} onclick={() => void exportShown()}>EXPORT</button></span>
    <input bind:this={picker} type="file" accept=".json,application/json" multiple hidden data-conv-file onchange={(e) => void importPicked(e)} /></div>
  <div class="rows">
    {#if !shown.length}<p class="note pad">{q ? 'Nothing matches.' : a.scope === 'project' ? 'No conversations in this project yet.' : 'No conversations yet.'}</p>{/if}
    {#each groups as [g, list] (g)}
      <div class="grp">{g}</div>
      {#each list as m (m.id)}
        {@const c = a.conn(m.connection)}
        <div class="cv" class:cur={m.id === a.current.id} data-conv={m.title} role="button" tabindex="0"
          onclick={() => { if (renaming !== m.id) void a.open(m.id); }} ondblclick={() => (renaming = m.id)} oncontextmenu={(e) => menu(e, m)} onkeydown={(e) => { if (e.key === 'Enter' && renaming !== m.id) void a.open(m.id); }}>
          <div class="a">
            {#if renaming === m.id}
              <!-- svelte-ignore a11y_autofocus -->
              <input class="ren" value={m.title} autofocus onclick={(e) => e.stopPropagation()} onkeydown={(e) => { stop(e); if (e.key === 'Enter') rename(e, m.id); if (e.key === 'Escape') renaming = null; }} onblur={(e) => rename(e, m.id)} />
            {:else}<span class="ttl">{m.pinned ? '📌 ' : ''}{m.title}</span>{/if}
            {#if a.running(m.id)}<span class="tag g">RUNNING</span>{:else}<span class="w">{m.id === a.current.id ? 'open' : when(m.updated)}</span>{/if}
          </div>
          <div class="b"><span class="dot" style:background={c?.color ?? 'var(--line2)'}></span><span class="ell">{c?.name ?? m.connectionName ?? 'no connection'} · {m.messages} msg{m.messages === 1 ? '' : 's'} · {size(m.bytes)}{a.scope === 'all' && m.projectName ? ` · ${m.projectName}` : ''}</span>
            <button class="mini" aria-label={`${m.title} menu`} onclick={(e) => { e.stopPropagation(); menu(e, m); }}>⋯</button></div>
        </div>
      {/each}
    {/each}
  </div>

  <div class="foot">
    <button class="r lnk" data-storage onclick={() => { storage = !storage; void a.refresh(); }}><span>{storage ? '▾' : '▸'} CONVERSATIONS · {size(a.bytesUsed)}{budgetBytes ? ` of ${size(budgetBytes)}` : ''}</span><span>{a.list.filter((m) => !m.cleared).length} kept</span></button>
    <div class="meter"><i style:width={`${budgetBytes ? Math.min(100, (a.bytesUsed / budgetBytes) * 100) : a.usage?.quota ? Math.min(100, (a.bytesUsed / a.usage.quota) * 100) : 0}%`} style:background="var(--orange)"></i></div>
    {#if storage}
      <div class="kv" data-setting="agent.budget"><span>BUDGET</span><span class="seg">{#each BUDGETS as b (b)}<button class:on={a.budget === b} data-budget={b} onclick={() => a.setBudget(b)}>{b === 'auto' ? 'AUTO' : `${b} MB`}</button>{/each}</span></div>
      <p class="note">Past the budget{a.budget === 'auto' ? ' (AUTO: only when the browser is short of space)' : ', or when the browser is short of space'}, the least recently used conversations are cleared. Pinned ones and the open one never are.</p>
      {#if a.usage}
        <div class="kv"><span>ALL OF WUBL</span><span>{size(a.usage.usage)} of {a.usage.quota > 1024 * MB ? `${(a.usage.quota / 1024 / MB).toFixed(1)} GB` : size(a.usage.quota)}</span></div>
        <div class="meter"><i style:width={`${a.usage.quota ? Math.min(100, (a.bytesUsed / a.usage.quota) * 100) : 0}%`} style:background="var(--orange)"></i><i style:width={`${a.usage.quota ? Math.min(100, (Math.max(0, a.usage.usage - a.bytesUsed) / a.usage.quota) * 100) : 0}%`} style:background="var(--blue)"></i></div>
        <p class="note">Orange: conversations. Blue: modules, projects and samples, which are never cleared here.</p>
      {/if}
      <div class="kv"><span>KEEP STORAGE</span>{#if a.persisted}<span class="tag g">ASKED ✓</span>{:else}<button class="btn" onclick={() => void a.askPersist()}>ASK</button>{/if}</div>
      <p class="note">{a.persisted ? 'The browser keeps wubl’s data unless you clear it yourself.' : 'Asks the browser not to clear wubl’s data on its own when the disk fills up.'}</p>
      {#if a.tombstones.length}
        <div class="grp">CLEARED</div>
        {#each a.tombstones as m (m.id)}<div class="cv gone" data-tombstone><div class="a"><span class="ttl">{m.title}</span><span class="w">{when(m.updated)}</span></div><div class="b">cleared {when(m.cleared!)} · {size(m.bytes)}</div></div>{/each}
      {/if}
    {/if}
  </div>
</div>

<style>
  .page { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .rows { flex: 1; min-height: 0; overflow: auto; }
  .search { padding: 6px 8px 2px; }
  .search input { width: 100%; height: 22px; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 600 10.5px var(--mono); padding: 0 6px; box-sizing: border-box; }
  input:focus-visible { outline: 2px solid var(--orange); }
  .pad { padding: 4px 8px; }
  .pn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .kv { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 22px; }
  .kv > span:first-child { color: var(--muted); font-size: 10px; white-space: nowrap; }
  .seg { display: flex; gap: 1px; }
  .seg button, .mini { border: 0; border-radius: 2px; padding: 3px 5px; background: #1C1C22; color: var(--muted); font: 700 9px var(--mono); }
  .seg button.on { background: var(--text); color: var(--ground); }
  .seg button:disabled { opacity: 0.4; }
  .io { margin-left: auto; }
  .grp { padding: 8px 8px 3px; font: 700 8.5px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .cv { padding: 5px 8px 6px; display: flex; flex-direction: column; gap: 2px; border-left: 2px solid transparent; cursor: default; }
  .cv:hover { background: #121217; }
  .cv:focus-visible { outline: 2px solid var(--orange); outline-offset: -2px; }
  .cv.cur { border-left-color: var(--orange); background: #15151A; }
  .cv.gone { opacity: 0.45; }
  .a { display: flex; align-items: center; gap: 6px; font: 600 11px var(--mono); }
  .ttl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ren { flex: 1; min-width: 0; height: 20px; background: var(--ground); border: 1px solid var(--orange); border-radius: 2px; color: var(--text); font: 600 11px var(--mono); padding: 0 4px; }
  .w { color: var(--muted); font-size: 9.5px; font-weight: 500; flex-shrink: 0; }
  .b { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 9.5px; }
  .ell { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .b .mini { opacity: 0; }
  .cv:hover .b .mini, .cv:focus-within .b .mini { opacity: 1; }
  .dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; display: inline-block; }
  .tag { font: 700 8px var(--mono); letter-spacing: 0.08em; padding: 1px 4px; border-radius: 2px; flex-shrink: 0; }
  .tag.g { color: var(--green); border: 1px solid color-mix(in srgb, var(--green) 45%, transparent); }
  .meter { height: 6px; border-radius: 3px; background: #1C1C22; overflow: hidden; display: flex; flex-shrink: 0; }
  .meter i { display: block; height: 100%; }
  .foot { flex-shrink: 0; max-height: 60%; overflow: auto; border-top: 1px solid var(--line); padding: 7px 8px; display: flex; flex-direction: column; gap: 5px; font-size: 9.5px; color: var(--muted); }
  .lnk { display: flex; justify-content: space-between; background: none; border: 0; padding: 0; color: var(--muted); font: 9.5px var(--mono); letter-spacing: 0.04em; }
  .btn { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); font: 700 9.5px var(--mono); color: var(--soft); }
  .warn { margin: 6px 8px 0; border: 1px solid color-mix(in srgb, var(--yellow) 50%, transparent); background: color-mix(in srgb, var(--yellow) 8%, transparent); border-radius: 3px; padding: 7px 8px; font-size: 10px; line-height: 1.45; color: var(--text); }
  .note { margin: 0; color: var(--muted); font-size: 9.5px; line-height: 1.45; }
  .foot .grp { padding: 6px 0 2px; }
  .foot .cv { padding-left: 0; padding-right: 0; }
</style>
