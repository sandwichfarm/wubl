<script lang="ts">
  /**
   * PROFILE's PROJECTS, and the selected one beside them. Yours: every project kept here with its publish state, then
   * songs you published that aren't here. Someone else's: their published songs, opened as a new project.
   */
  import type { Snippet } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import type { PersonModel } from '../nostr/person.svelte.ts';
  import { closeProfile } from '../nostr/person.svelte.ts';
  import type { ProjectRow } from '../nostr/profile-projects.ts';
  import { ago } from '../nostr/discover-ui.ts';
  import { GLYPH } from '../nostr/states.ts';
  import { openId, openProject } from '../library.ts';
  import StateGlyph from './StateGlyph.svelte';

  let { store, model, rows, own, full, children }: { store: Store; model: PersonModel; rows: ProjectRow[]; own: boolean; full: boolean; children?: Snippet } = $props();

  type Filter = 'all' | 'published' | 'here';
  let filter = $state<Filter>('all');
  let picked = $state<string | null>(null);
  let busy = $state(false);
  let note = $state<{ text: string; ok: boolean } | null>(null);
  const shown = $derived(rows.filter((r) => filter === 'all' || (filter === 'here' ? !!r.local : !!r.song)));
  const sel = $derived(shown.find((r) => r.id === picked) ?? shown[0] ?? null);
  $effect(() => { void sel?.id; note = null; });

  async function open(r: ProjectRow) {
    if (busy) return;
    busy = true;
    try {
      if (r.local) {
        if (r.local.id !== openId()) await openProject(store, r.local.id);
        closeProfile();
      } else if (r.song) {
        note = { text: 'checking · fetching · verifying file hashes', ok: true };
        note = await model.openSong(store, r.song.key, (text) => { note = { text, ok: true }; });
      }
    } catch (e) { note = { text: e instanceof Error ? e.message : String(e), ok: false }; }
    finally { busy = false; }
  }
  function move(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = shown.findIndex((r) => r.id === sel?.id) + (e.key === 'ArrowDown' ? 1 : -1);
    if (shown[i]) picked = shown[i].id;
  }
</script>

<main class="mid" data-profile-main>
  {#if !full}{@render children?.()}{/if}
  <div class="ph">
    <span class="lb">Projects</span><span class="count">{rows.length}</span>
    {#if own}
      <span class="seg" role="tablist" aria-label="Which projects">
        {#each [['all', 'ALL'], ['published', 'PUBLISHED'], ['here', 'ON THIS COMPUTER']] as [id, label] (id)}
          <button role="tab" aria-selected={filter === id} class:on={filter === id} onclick={() => { filter = id as Filter; }} data-profile-filter={id}>{label}</button>
        {/each}
      </span>
    {/if}
  </div>
  <div class="head"><span></span><span>PROJECT</span><span>{own ? 'STATE' : 'LICENCE'}</span><span>BPM</span><span>KEY</span><span>WHEN</span></div>
  <div class="rows" role="listbox" tabindex="0" aria-label="Projects" onkeydown={move} data-count={shown.length}>
    {#each shown as r (r.id)}
      <button class="row" class:sel={r.id === sel?.id} role="option" aria-selected={r.id === sel?.id} onclick={() => { picked = r.id; }} ondblclick={() => void open(r)} data-profile-project={r.id} data-state={r.state ?? ''}>
        <span class="g">SO</span>
        <span class="it"><b>{r.title}</b><span class="sub">{r.sub}</span></span>
        {#if r.state}<span class="st"><StateGlyph state={r.state} size={10} /><span style:color={GLYPH[r.state].colour}>{GLYPH[r.state].label}</span></span>
        {:else}<span class="st">{r.song?.license ?? '—'}</span>{/if}
        <span class="num">{r.bpm ?? '—'}</span><span class="num">{r.musicalKey ?? '—'}</span>
        <span class="when">{ago(r.when / 1000)}</span>
      </button>
    {:else}
      <div class="empty" data-profile-projects-empty>{own ? 'No projects yet.' : 'No published songs found.'}</div>
    {/each}
  </div>
</main>

<section class="detail" data-profile-detail={sel?.id ?? ''}>
  {#if sel}
    <div class="dh"><span class="big">SO</span><span class="dt"><b>{sel.title}</b><span class="meta">{sel.local ? 'PROJECT' : 'SONG'}{own ? ' · YOURS' : ''}</span></span></div>
    {#if sel.song?.description}<p class="desc">{sel.song.description}</p>{/if}
    <div class="facts">
      {#if sel.state}<div><span>STATE</span><b style:color={GLYPH[sel.state].colour}>{GLYPH[sel.state].label.toLowerCase()}</b></div>{/if}
      <div><span>{sel.local ? 'SAVED' : 'PUBLISHED'}</span><b>{ago(sel.when / 1000)}</b></div>
      {#if sel.local?.facts}<div><span>TRACKS</span><b>{sel.local.facts.tracks}</b></div>{/if}
      {#if sel.song?.license}<div><span>LICENCE</span><b>{sel.song.license}</b></div>{/if}
      {#if sel.local?.versions.length}<div><span>VERSIONS</span><b>{sel.local.versions.length}</b></div>{/if}
    </div>
    <button class="pri" disabled={busy} onclick={() => void open(sel)} data-profile-open={sel.id}>
      {busy ? 'FETCHING…' : sel.local ? (sel.local.id === openId() ? 'OPEN · ALREADY OPEN' : 'OPEN') : 'OPEN AS A NEW PROJECT'}
    </button>
    {#if note}<p class="note" class:bad={!note.ok} data-profile-open-note>{note.text}</p>{/if}
    <p class="fine">↑ ↓ select · double-click opens · Esc closes</p>
  {/if}
</section>

<style>
  .mid { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: auto; }
  .ph { display: flex; align-items: center; gap: 10px; padding: 18px 16px 8px; }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; }
  .count { font: 11px var(--mono); color: var(--muted); }
  .seg { margin-left: auto; display: flex; border: 1px solid var(--line2); border-radius: 3px; overflow: hidden; }
  .seg button { height: 24px; padding: 0 10px; border: 0; background: none; color: #b4b4be; font: 800 10px var(--mono); cursor: pointer; }
  .seg button.on { background: var(--text); color: var(--ground); }
  .head, .row { display: grid; grid-template-columns: 30px minmax(0, 1fr) 150px 50px 64px 80px; gap: 12px; align-items: center; padding: 0 16px; }
  .head { padding-top: 6px; padding-bottom: 6px; border-bottom: 1px solid var(--line); font: 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .rows { outline: none; }
  .row { width: 100%; height: 52px; border: 0; border-bottom: 1px solid #1b1b20; background: transparent; color: var(--text); text-align: left; cursor: pointer; font-family: var(--sans); }
  .row:hover:not(.sel) { background: #121216; }
  .row.sel { background: var(--card); box-shadow: inset 2px 0 0 var(--orange); }
  .g, .big { border-radius: 3px; background: var(--orange); color: var(--ground); font: 800 10px var(--mono); display: flex; align-items: center; justify-content: center; }
  .g { width: 28px; height: 28px; }
  .it { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .it b { font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { font: 10px var(--mono); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .st { display: flex; align-items: center; gap: 6px; font: 700 10px var(--mono); letter-spacing: 0.06em; color: var(--muted); overflow: hidden; white-space: nowrap; }
  .num { font: 11px var(--mono); }
  .when { font: 10px var(--mono); color: var(--muted); }
  .empty { padding: 24px 16px; font-size: 13px; color: var(--muted); }
  .detail { background: var(--panel); border-left: 1px solid var(--line); padding: 18px; display: flex; flex-direction: column; gap: 14px; overflow: auto; }
  .dh { display: flex; gap: 12px; align-items: center; }
  .big { width: 44px; height: 44px; flex-shrink: 0; font-size: 14px; }
  .dt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .dt b { font-size: 22px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { font: 10px var(--mono); color: var(--muted); }
  .desc { margin: 0; font-size: 14px; line-height: 1.5; color: #c9c9d2; white-space: pre-line; overflow-wrap: anywhere; }
  .facts { background: var(--card); border-radius: 3px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; font-family: var(--mono); }
  .facts div { display: flex; justify-content: space-between; gap: 10px; font-size: 11px; }
  .facts span { color: var(--muted); }
  .pri { height: 34px; border: 0; border-radius: 3px; background: var(--text); color: var(--ground); font: 800 11px var(--mono); cursor: pointer; }
  .pri:disabled { opacity: 0.4; cursor: default; }
  .note { margin: -6px 0 0; font: 10px/1.5 var(--mono); color: var(--green); }
  .note.bad { color: var(--pink); }
  .fine { margin: auto 0 0; font: 10px/1.5 var(--mono); color: var(--muted); }
</style>
