<script lang="ts">
  /**
   * PROJECTS (⌘O): every song kept in this browser as a sortable table (name, tags, bpm, key, length, tracks,
   * versions, updated), filtered by text and tags, with the selected project's info, versions and actions beside it.
   */
  import { onMount, untrack } from 'svelte';
  import { emptyProject } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';
  import { sortProjects, tagCounts, when, type ProjectInfo, type SortKey } from '../projects.ts';
  import { duration, songFacts } from '../project-info.ts';
  import { deleteProject, downloadProject, ensureOpen, library, openId, openProject, restoreVersion, savedNote, saveVersion, setProjectInfo, shareProject, startProject } from '../library.ts';
  import { demoProject } from '../demo.ts';
  import { starterProject } from '../starter.ts';
  import InfoEditor from './InfoEditor.svelte';
  import StateGlyph from './StateGlyph.svelte';
  import { copyText } from './clipboard.ts';
  import { publishing } from '../nostr/publishing.svelte.ts';
  import { GLYPH, type ItemState } from '../nostr/states.ts';

  let { store, onclose, onopenfile }: { store: Store; onclose: () => void; onopenfile: () => void } = $props();

  $effect(() => { untrack(() => store.overlay++); return () => untrack(() => store.overlay--); });

  let query = $state('');
  let picked = $state<string[]>([]);
  let sort = $state<SortKey>('updated');
  let all = $state<ProjectInfo[]>([]);
  let current = $state<string | null>(null);
  let sel = $state<string | null>(null);
  /** The selected version of the selected project. */
  let ver = $state<number | null>(null);
  let naming = $state(false);
  let text = $state('');
  let busy = $state(false);
  let newMenu = $state(false);
  let storage = $state<{ used: number; quota: number; persisted: boolean } | null>(null);
  let search: HTMLInputElement;

  const list = $derived(sortProjects(all.filter((p) => picked.every((t) => (p.tags ?? []).includes(t))), sort));
  const hidden = $derived(all.length - list.length);
  const tags = $derived(tagCounts(all));
  const selected = $derived(list.find((p) => p.id === sel) ?? null);
  /** The open project's facts come from the song on screen (fresher than the list's copy). */
  const factsOf = (p: ProjectInfo) => (p.id === current ? songFacts(store.project) : p.facts);

  async function refresh() {
    all = await library.list(query);
    current = openId();
    if (!sel || !all.some((p) => p.id === sel)) { sel = all.find((p) => p.id === current)?.id ?? all[0]?.id ?? null; ver = null; }
  }
  async function readStorage() {
    try {
      const e = await navigator.storage?.estimate?.();
      const persisted = (await navigator.storage?.persisted?.()) ?? false;
      if (e) storage = { used: e.usage ?? 0, quota: e.quota ?? 0, persisted };
    } catch { storage = null; }
  }

  let box: HTMLDivElement;
  onMount(() => {
    void ensureOpen(store).then(refresh); void readStorage(); search?.focus();
    // Keys still reach the dialog when focus fell out of it (a deleted row, a click on the backdrop's edge).
    const stray = (e: KeyboardEvent) => { if (!box?.contains(document.activeElement)) { e.preventDefault(); e.stopPropagation(); onkey(e); } };
    window.addEventListener('keydown', stray, true);
    return () => window.removeEventListener('keydown', stray, true);
  });

  async function act(fn: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (e) { store.flash(e instanceof Error ? e.message : String(e)); }
    busy = false;
    await refresh();
  }

  const open = () => act(async () => {
    if (!sel) return;
    if (ver) await restoreVersion(store, sel, ver);
    else if (sel !== current) await openProject(store, sel);
    onclose();
  });
  const start = (p: Parameters<typeof startProject>[1], preset?: 'ARRANGE' | 'COMPOSE') => act(async () => {
    newMenu = false;
    const info = await startProject(store, p);
    if (preset) store.usePreset(preset);
    sel = info.id;
    onclose();
  });
  const confirmVersion = () => act(async () => { const r = await saveVersion(store, text); sel = r.project.id; ver = r.version.n; naming = false; });
  function startVersion() { naming = true; text = ''; queueMicrotask(() => document.querySelector<HTMLInputElement>('.projects .vname')?.focus()); }
  const duplicate = () => act(async () => { if (sel) { sel = (await library.duplicate(sel)).id; ver = null; } });
  const remove = () => act(async () => {
    if (!selected) return;
    if (!confirm(`Delete ${selected.name} and its ${selected.versions.length} version${selected.versions.length === 1 ? '' : 's'}?`)) return;
    await deleteProject(selected.id);
    sel = null;
  });
  const songOf = async () => (sel === current ? store.project : await library.load(sel!));
  const file = () => act(async () => { const p = await songOf(); if (p) store.flash(savedNote(await downloadProject(p))); });
  const share = () => act(async () => {
    const p = await songOf();
    if (p) { const how = await shareProject(p); store.flash(how === 'clipboard' ? 'project copied: paste it into IMPORT › SONG FILE or a message' : how === 'modules' ? 'it uses modules written here, which text can\'t carry: downloaded a .wubl.zip to send instead' : 'the clipboard is blocked: downloaded the file instead'); }
  });
  const persist = () => act(async () => {
    const ok = await navigator.storage?.persist?.();
    store.flash(ok ? 'this browser will keep wubl\'s storage unless you clear it yourself' : 'the browser said no: it may still clear wubl\'s storage when space runs low');
    await readStorage();
  });
  const toggleTag = (t: string) => { picked = picked.includes(t) ? picked.filter((x) => x !== t) : [...picked, t]; };
  const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(1)} MB`);

  function onkey(e: KeyboardEvent) {
    e.stopPropagation();
    const typing = (e.target as HTMLElement).matches('input, textarea');
    if (e.key === 'Escape') { e.preventDefault(); if (naming) naming = false; else if (newMenu) newMenu = false; else onclose(); return; }
    if (naming) { if (e.key === 'Enter') { e.preventDefault(); void confirmVersion(); } return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); startVersion(); return; }
    if (typing && e.target !== search) return;
    const i = list.findIndex((p) => p.id === sel);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.id ?? sel; ver = null; }
    else if (e.key === 'Enter') { e.preventDefault(); void open(); }
  }
  const BASE_COLS: [SortKey | null, string][] = [[null, ''], ['name', 'NAME'], [null, 'TAGS'], ['bpm', 'BPM'], [null, 'KEY'], ['length', 'LENGTH'], [null, 'TRACKS'], [null, 'VER'], ['updated', 'UPDATED']];
  /** The NOSTR column shows only while signed in: the ledger is per account. */
  const nostr = $derived(publishing.status === 'ready');
  const COLS = $derived<[SortKey | null, string][]>(nostr ? [...BASE_COLS, [null, 'NOSTR']] : BASE_COLS);
  function nostrText(id: string, st: ItemState): string {
    if (st === 'draft') return 'NEVER';
    if (st === 'needs-signature') return 'SIGNING';
    if (st === 'modified' && id === current && publishing.plan) return `MODIFIED · ${publishing.plan.rollup.toPublish}`;
    return GLYPH[st].label;
  }
</script>

<div class="scrim" role="presentation" onpointerdown={onclose}></div>
<div class="projects" role="dialog" aria-label="Projects" tabindex="-1" onkeydown={onkey} bind:this={box}>
  <div class="left">
    <div class="bar">
      <span class="lbl">PROJECTS</span><span class="lbl n">{all.length}</span>
      <input bind:this={search} class="in search" placeholder="search name, tag, author, version" bind:value={query} oninput={() => void refresh()} />
      <span class="gap"></span>
      <label class="lbl" for="proj-sort">SORT</label>
      <select id="proj-sort" class="in sel" bind:value={sort}>
        <option value="updated">UPDATED</option><option value="created">CREATED</option><option value="name">NAME</option><option value="bpm">BPM</option><option value="length">LENGTH</option>
      </select>
      <button onclick={() => { onopenfile(); onclose(); }} title="open a song file (.wubl.zip or .wubl.json) as a new project; dropping one on the studio does the same">⤒ OPEN FILE</button>
      <div class="newwrap">
        <button class="hot" aria-haspopup="menu" aria-expanded={newMenu} onclick={() => (newMenu = !newMenu)}>+ NEW ▾</button>
        {#if newMenu}
          <div class="newmenu" role="menu">
            <button role="menuitem" onclick={() => start(emptyProject())}>Empty song</button>
            <button role="menuitem" onclick={() => start(demoProject(), 'ARRANGE')}>Demo song</button>
            <button role="menuitem" onclick={() => start(starterProject(), 'COMPOSE')}>Starter groove</button>
          </div>
        {/if}
      </div>
    </div>
    {#if tags.length}
      <div class="tagrow">
        <span class="lbl">TAGS</span>
        {#each tags as t (t.tag)}<button class="chip" class:on={picked.includes(t.tag)} aria-pressed={picked.includes(t.tag)} onclick={() => toggleTag(t.tag)} data-tag={t.tag}>{t.tag} <span class="c">{t.count}</span></button>{/each}
        {#if picked.length}<button class="chip clear" onclick={() => (picked = [])}>clear</button>{/if}
      </div>
    {/if}
    <div class="table">
      <table>
        <thead><tr>{#each COLS as [k, l], i (i)}<th>{#if k}<button class="th" class:on={sort === k} onclick={() => (sort = k)}>{l}{sort === k ? ' ▾' : ''}</button>{:else}{l}{/if}</th>{/each}</tr></thead>
        <tbody>
          {#each list as p (p.id)}
            {@const f = factsOf(p)}
            <tr class:sel={sel === p.id} class:open={p.id === current} onclick={() => { sel = p.id; ver = null; }} ondblclick={open} data-project={p.name}>
              <td class="dotc">{#if p.id === current}<span class="dot" title="open"></span>{/if}</td>
              <td class="nm">{p.name}</td>
              <td class="tg">{#each (p.tags ?? []).slice(0, 3) as t (t)}<span class="t">{t}</span>{/each}{#if (p.tags ?? []).length > 3}<span class="dim">+{(p.tags ?? []).length - 3}</span>{/if}</td>
              <td>{f ? Math.round(f.bpm) : '—'}</td>
              <td>{f?.key ?? '—'}</td>
              <td>{f ? `${duration(f.seconds)}${f.bars ? ` · ${Math.round(f.bars)} bars` : ''}` : '—'}</td>
              <td>{f?.tracks ?? '—'}</td>
              <td>{p.versions.length}</td>
              <td>{when(p.updated)}</td>
              {#if nostr}
                {@const st = publishing.projectState(p.id)}
                <td class="ns" data-nostr-project={p.id} style:color={st === 'draft' || st === 'built-in' ? 'var(--muted)' : GLYPH[st].colour}><StateGlyph state={st} size={10} /> {nostrText(p.id, st)}{#if publishing.isUnlisted(p.id)}{@const link = publishing.linkOf(p.id)} <span class="tag" data-nostr-unlisted={p.id}>UNLISTED</span>{#if link} <button class="cp" title="anyone with this link can open the song; it can’t be revoked" onclick={(e) => { e.stopPropagation(); void copyText(link).then((ok) => store.flash(ok ? 'link copied' : 'the browser did not allow copying')); }} data-nostr-copy-link={p.id}>COPY LINK</button>{/if}{/if}</td>
              {/if}
            </tr>
          {:else}
            <tr><td colspan={COLS.length} class="empty">{query || picked.length ? 'no project matches' : 'no projects yet'}</td></tr>
          {/each}
        </tbody>
      </table>
    </div>
    <div class="hint">{#if hidden}{hidden} more hidden by the tag filter · {/if}↑↓ select · ENTER or double-click opens · ⌘S saves a version · rename with TITLE</div>
    <div class="foot">
      {#if storage}
        <span>stored in this browser · {all.length} project{all.length === 1 ? '' : 's'} · {all.reduce((n, p) => n + p.versions.length, 0)} versions · {mb(storage.used)} of {mb(storage.quota)}</span>
        <span class="gap"></span>
        {#if storage.persisted}<span class="ok">● the browser keeps this storage</span>
        {:else}<span>the browser may clear this storage when space runs low</span><button onclick={persist} title="ask the browser not to clear wubl's storage">PERSIST</button>{/if}
      {:else}<span>stored in this browser</span>{/if}
    </div>
  </div>

  <div class="right">
    {#if selected}
      <div class="rtop"><span class="lbl">PROJECT INFO</span><span class="gap"></span>{#if selected.id === current}<span class="lbl live">● OPEN</span>{/if}</div>
      <div class="rbody">
        {#key selected.id}
          <InfoEditor compact title={selected.id === current ? store.project.name : selected.name}
            authors={(selected.id === current ? store.project.meta?.authors : selected.authors) ?? []}
            tags={(selected.id === current ? store.project.meta?.tags : selected.tags) ?? []}
            about={(selected.id === current ? store.project.meta?.about : selected.about) ?? ''}
            facts={factsOf(selected)} created={selected.created} updated={selected.updated} meta={selected.id === current ? store.project.meta ?? null : undefined}
            onchange={(f) => void act(() => setProjectInfo(store, selected.id, f))} />
        {/key}
        <div class="lbl vl">VERSIONS</div>
        {#each selected.versions as v (v.n)}
          <button class="ver" class:sel={ver === v.n} onclick={() => (ver = ver === v.n ? null : v.n)} ondblclick={open} data-version={v.n}>
            <span>v{v.n} · {v.label}</span><span class="dim">{when(v.at)}</span>
          </button>
        {:else}
          <div class="dim none">no versions yet: ⌘S keeps one</div>
        {/each}
        {#if naming}
          <div class="vrow">
            <input class="in vname" placeholder="name this version (ENTER)" bind:value={text} />
            <button class="hot" onclick={confirmVersion}>SAVE</button>
          </div>
        {/if}
      </div>
      <div class="actions">
        <button class="hot" disabled={busy || (!ver && selected.id === current)} onclick={open}>{ver ? `RESTORE v${ver}` : selected.id === current ? 'OPEN NOW' : 'OPEN'}</button>
        <button onclick={startVersion} title="⌘S">SAVE VERSION</button>
        <button onclick={duplicate}>DUPLICATE</button>
        <button onclick={file} title="download the song file">FILE ⤓</button>
        <button onclick={share} title="copy the song file's text to the clipboard">SHARE</button>
        <span class="gap"></span>
        <button class="danger" onclick={remove}>DELETE</button>
      </div>
    {:else}
      <div class="dim none">select a project</div>
    {/if}
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 40; background: rgba(0, 0, 0, 0.35); }
  .projects { position: fixed; z-index: 41; left: 24px; right: 24px; top: 44px; bottom: 34px; max-width: 1500px; margin: 0 auto; display: flex; background: var(--panel); border: 1px solid var(--line2); outline: none; font-family: var(--mono); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6); }
  .left { flex: 1; min-width: 0; display: flex; flex-direction: column; border-right: 1px solid var(--line2); }
  .right { width: 420px; flex-shrink: 0; display: flex; flex-direction: column; min-height: 0; }
  .bar { display: flex; gap: 8px; align-items: center; padding: 12px 14px 8px; }
  .lbl { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .lbl.n { color: var(--soft); }
  .lbl.live { color: var(--orange); }
  .gap { flex: 1; }
  .in { background: var(--ground); border: 1px solid var(--line2); color: var(--text); font: 11px var(--mono); padding: 5px 7px; }
  .search { width: 280px; min-width: 120px; flex-shrink: 1; }
  .sel { padding: 4px; font-weight: 700; font-size: 10px; }
  button { background: transparent; border: 1px solid var(--line2); color: var(--text); font: 700 10px var(--mono); letter-spacing: 0.04em; padding: 5px 8px; white-space: nowrap; }
  button:disabled { color: var(--muted); opacity: 0.5; }
  .hot { background: var(--orange); border-color: var(--orange); color: #0a0a0c; }
  .hot:disabled { background: transparent; border-color: var(--line2); color: var(--muted); opacity: 1; }
  .danger { color: var(--pink); }
  .newwrap { position: relative; }
  .newmenu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 5; display: flex; flex-direction: column; min-width: 170px; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; padding: 3px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55); }
  .newmenu button { border: 0; text-align: left; font: 600 11px var(--mono); padding: 5px 8px; }
  .newmenu button:hover { background: var(--line2); }
  .tagrow { display: flex; gap: 6px; align-items: center; padding: 0 14px 10px; flex-wrap: wrap; }
  .chip { font: 600 10px var(--mono); padding: 3px 7px; border-radius: 10px; color: var(--soft); }
  .chip .c { color: var(--muted); font-weight: 400; }
  .chip.on { background: var(--text); color: var(--ground); border-color: var(--text); }
  .chip.on .c { color: var(--line2); }
  .chip.clear { border-style: dashed; color: var(--muted); }
  .ns { white-space: nowrap; font-weight: 700; }
  .tag { border: 1px solid var(--muted); border-radius: 2px; padding: 1px 5px; font-size: 9px; letter-spacing: 0.08em; margin: 0 8px; color: var(--soft); }
  .cp { padding: 2px 6px; }
  .table { flex: 1; min-height: 0; overflow: auto; }
  table { border-collapse: collapse; width: 100%; }
  th { position: sticky; top: 0; background: var(--panel); font: 700 9px var(--mono); letter-spacing: 0.1em; color: var(--muted); padding: 6px 8px; text-align: left; border-bottom: 1px solid var(--line2); white-space: nowrap; }
  .th { border: 0; padding: 0; font: inherit; color: inherit; letter-spacing: inherit; }
  .th.on { color: var(--text); }
  td { padding: 7px 8px; font: 500 11px var(--mono); color: var(--soft); border-bottom: 1px solid var(--line); white-space: nowrap; }
  tr { cursor: default; }
  tr.sel td { background: var(--card); }
  td.nm { color: var(--text); font-weight: 700; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
  tr.open td.nm { color: var(--orange); }
  td.dotc { width: 10px; padding-right: 0; }
  .dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--orange); }
  .t { font: 600 9px var(--mono); padding: 1px 5px; border-radius: 2px; background: var(--line); color: var(--soft); margin-right: 3px; }
  .dim { color: var(--muted); }
  .empty { padding: 14px 8px; color: var(--muted); }
  .hint { padding: 8px 14px; font-size: 10px; color: var(--muted); }
  .foot { display: flex; gap: 8px; align-items: center; padding: 8px 14px; border-top: 1px solid var(--line2); font-size: 10px; color: var(--muted); flex-wrap: wrap; }
  .foot .ok { color: var(--green); }
  .rtop { display: flex; align-items: center; padding: 12px 16px 6px; }
  .rbody { flex: 1; min-height: 0; overflow: auto; padding: 0 16px 8px; }
  .vl { padding: 12px 0 4px; }
  .ver { display: flex; width: 100%; border: 0; justify-content: space-between; gap: 8px; padding: 5px 6px; font: 500 11px var(--mono); color: var(--soft); text-align: left; }
  .ver.sel { background: var(--card); color: var(--text); }
  .none { padding: 6px; font-size: 11px; }
  .vrow { display: flex; gap: 6px; padding-top: 6px; }
  .vrow .in { flex: 1; }
  .actions { display: flex; gap: 4px; flex-wrap: wrap; padding: 10px 16px; border-top: 1px solid var(--line2); }
  @media (max-width: 1299px) { .right { width: 360px; } .search { width: 180px; } }
</style>
