<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { when, type ProjectInfo } from '../projects.ts';
  import { deleteProject, downloadProject, ensureOpen, library, newProject, openId, openProject, renameProject, restoreVersion, savedNote, saveVersion, shareProject } from '../library.ts';

  let { store, onclose, onopenfile }: { store: Store; onclose: () => void; onopenfile: () => void } = $props();

  $effect(() => { untrack(() => store.overlay++); return () => untrack(() => store.overlay--); });

  let query = $state('');
  let list = $state<ProjectInfo[]>([]);
  let current = $state<string | null>(null);
  /** The selected row: a project, or one of its versions. */
  let sel = $state<{ id: string; n?: number } | null>(null);
  let naming = $state<'version' | 'rename' | null>(null);
  let text = $state('');
  let busy = $state(false);
  let search: HTMLInputElement;

  async function refresh() {
    list = await library.list(query);
    current = openId();
    if (!sel || !list.some((p) => p.id === sel!.id)) sel = list.find((p) => p.id === current) ? { id: current! } : list[0] ? { id: list[0].id } : null;
  }

  onMount(() => { void ensureOpen(store).then(refresh); search?.focus(); });

  const selected = $derived(list.find((p) => p.id === sel?.id) ?? null);

  async function act(fn: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (e) { store.flash(e instanceof Error ? e.message : String(e)); }
    busy = false;
    await refresh();
  }

  const open = () => act(async () => {
    if (!sel) return;
    if (sel.n) await restoreVersion(store, sel.id, sel.n);
    else if (sel.id !== current) await openProject(store, sel.id);
    onclose();
  });
  const confirmName = () => act(async () => {
    if (naming === 'version') { const r = await saveVersion(store, text); sel = { id: r.project.id, n: r.version.n }; }
    else if (naming === 'rename' && sel) await renameProject(store, sel.id, text);
    naming = null;
  });
  function startName(kind: 'version' | 'rename') {
    naming = kind;
    text = kind === 'rename' ? selected?.name ?? '' : '';
    queueMicrotask(() => document.querySelector<HTMLInputElement>('.projects .name')?.focus());
  }
  const duplicate = () => act(async () => { if (sel) sel = { id: (await library.duplicate(sel.id)).id }; });
  const remove = () => act(async () => {
    if (!selected) return;
    if (!confirm(`Delete ${selected.name} and its ${selected.versions.length} version${selected.versions.length === 1 ? '' : 's'}?`)) return;
    await deleteProject(selected.id);
    sel = null;
  });
  const songOf = async () => (sel?.id === current ? store.project : await library.load(sel!.id));
  const file = () => act(async () => { const p = await songOf(); if (p) store.flash(savedNote(await downloadProject(p))); });
  const share = () => act(async () => {
    const p = await songOf();
    if (p) { const how = await shareProject(p); store.flash(how === 'clipboard' ? 'project copied: paste it into OPEN FILE or a message' : how === 'modules' ? 'it uses modules written here, which text can\'t carry: downloaded a .wubl.zip to send instead' : 'the clipboard is blocked: downloaded the file instead'); }
  });

  function onkey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); if (naming) naming = null; else onclose(); return; }
    if (naming) { if (e.key === 'Enter') { e.preventDefault(); void confirmName(); } return; }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); startName('version'); return; }
    const rows: { id: string; n?: number }[] = list.flatMap((p) => [{ id: p.id }, ...p.versions.map((v) => ({ id: p.id, n: v.n }))]);
    const i = rows.findIndex((r) => r.id === sel?.id && r.n === sel?.n);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))] ?? sel; }
    else if (e.key === 'Enter') { e.preventDefault(); void open(); }
  }
</script>

<div class="scrim" role="presentation" onpointerdown={onclose}></div>
<div class="projects" role="dialog" aria-label="Projects" tabindex="-1" onkeydown={onkey}>
  <div class="top"><span class="lbl">PROJECTS</span><span class="lbl">⌘O</span></div>
  <div class="row1">
    <input bind:this={search} class="search" placeholder="search projects" bind:value={query} oninput={() => void refresh()} />
    <button class="hot" onclick={() => act(async () => { const p = await newProject(store); sel = { id: p.id }; onclose(); })}>+ NEW</button>
  </div>
  <div class="list">
    {#each list as p (p.id)}
      <button class="proj" class:sel={sel?.id === p.id && !sel?.n} onclick={() => (sel = { id: p.id })} ondblclick={open} data-project={p.name}>
        {#if p.id === current}<span class="dot"></span>{/if}
        <span class="nm" class:on={p.id === current}>{p.name}</span>
        <span class="meta">{p.id === current ? 'open · ' : ''}{p.versions.length} version{p.versions.length === 1 ? '' : 's'} · {when(p.updated)}</span>
      </button>
      {#if p.id === current || sel?.id === p.id}
        {#each p.versions as v (v.n)}
          <button class="ver" class:sel={sel?.id === p.id && sel?.n === v.n} onclick={() => (sel = { id: p.id, n: v.n })} ondblclick={open} data-version={v.n}>
            <span>v{v.n} · {v.label}</span><span class="meta">{when(v.at)}</span>
          </button>
        {/each}
      {/if}
    {:else}
      <div class="empty">{query ? 'no project matches' : 'no projects yet'}</div>
    {/each}
  </div>
  {#if naming}
    <div class="row1">
      <input class="search name" placeholder={naming === 'version' ? 'name this version (ENTER)' : 'project name (ENTER)'} bind:value={text} />
      <button class="hot" onclick={confirmName}>{naming === 'version' ? 'SAVE' : 'RENAME'}</button>
    </div>
  {/if}
  <div class="foot">
    <button disabled={!sel} onclick={open}>{sel?.n ? 'RESTORE' : 'OPEN'}</button>
    <button onclick={() => startName('version')} title="⌘⇧S">SAVE VERSION</button>
    <button disabled={!sel} onclick={duplicate}>DUPLICATE</button>
    <button disabled={!sel} onclick={() => startName('rename')}>RENAME</button>
    <button disabled={!sel} onclick={remove}>DELETE</button>
    <span class="gap"></span>
    <button onclick={() => { onopenfile(); onclose(); }} title="open a song file (.wubl.zip or .wubl.json) as a new project; dropping one on the studio does the same">OPEN FILE</button>
    <button disabled={!sel} onclick={file} title="download the project file">FILE ⤓</button>
    <button disabled={!sel} onclick={share} title="copy the project file's text to the clipboard">SHARE</button>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 40; }
  .projects { position: fixed; z-index: 41; left: 300px; top: 130px; width: 600px; max-height: calc(100vh - 220px); display: flex; flex-direction: column; background: var(--panel); border: 1px solid var(--line2); outline: none; }
  .top { display: flex; justify-content: space-between; padding: 10px 12px 6px; }
  .lbl { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .row1 { display: flex; gap: 8px; padding: 4px 12px 8px; }
  .search { flex: 1; background: var(--ground, #0a0a0c); border: 1px solid var(--line2); color: var(--text); font: 11px var(--mono); padding: 6px 8px; }
  button { background: transparent; border: 1px solid var(--line2); color: var(--text); font: 700 10px var(--mono); letter-spacing: 0.04em; padding: 5px 7px; }
  button:disabled { color: var(--muted); opacity: 0.5; }
  .hot { background: var(--orange); border-color: var(--orange); color: #0a0a0c; }
  .list { overflow: auto; flex: 1; min-height: 60px; border-bottom: 1px solid var(--line2); padding: 2px 4px 6px; }
  .proj, .ver { display: flex; width: 100%; border: 0; text-align: left; align-items: center; gap: 8px; padding: 6px 8px; font: 500 11px var(--mono); }
  .ver { padding-left: 24px; color: var(--soft, #c8c8d0); }
  .proj.sel, .ver.sel { background: var(--card, #16161b); }
  .nm { flex: 1; font-weight: 700; }
  .nm.on { color: var(--orange); }
  .ver span:first-child { flex: 1; }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--orange); }
  .meta { color: var(--muted); font-weight: 400; }
  .empty { padding: 12px 8px; color: var(--muted); font: 11px var(--mono); }
  .foot { display: flex; gap: 4px; padding: 8px 12px 10px; flex-wrap: wrap; }
  .gap { flex: 1; }
</style>
