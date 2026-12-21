<script lang="ts">
  /**
   * Choose a licence: the music shortlist first (all rights reserved, Creative Commons, public domain), then the
   * ones code uses, then a search of every licence SPDX lists. Each row says what the licence lets others do and
   * links to its official text. `allowed` greys out what the song this one came from does not permit.
   */
  import { licenseOf, SHORTLIST, termsLine, type License } from '../licenses/catalogue.ts';
  import { everyLicense, searchLicenses } from '../licenses/spdx.ts';
  import { untrack } from 'svelte';

  let { value, onchange, allowed = () => true, locked, label = 'Licence', inline = false, startOpen = false }: {
    value: string; onchange: (id: string) => void; allowed?: (id: string) => boolean;
    /** Why it can't be changed (share-alike, no derivatives); shown instead of opening. */
    locked?: string; label?: string;
    /** Open the list in the flow (inside a scrolling card) instead of over it. */
    inline?: boolean;
    /** Show the list at once (CHANGE LICENCE in the publish prompt). */
    startOpen?: boolean;
  } = $props();

  const current = $derived(licenseOf(value));
  let open = $state(untrack(() => startOpen));
  let query = $state('');
  let every = $state<readonly License[] | null>(null);
  let box = $state<HTMLDivElement>();

  const shown = $derived(query.trim() ? searchLicenses(every ?? SHORTLIST, query) : SHORTLIST);
  const groups = $derived([
    { name: 'MUSIC', rows: shown.filter((l) => l.group === 'music') },
    { name: 'CODE', rows: shown.filter((l) => l.group === 'code') },
    { name: `SPDX · ${every ? every.length : '…'}`, rows: shown.filter((l) => l.group === 'spdx') },
  ].filter((g) => g.rows.length));

  function toggle() {
    if (locked) return;
    open = !open;
    if (open) { query = ''; void everyLicense().then((l) => (every = l)); }
  }
  if (untrack(() => startOpen)) void everyLicense().then((l) => (every = l));
  function pick(l: License) { if (!allowed(l.id)) return; onchange(l.id); open = false; }
  function onkey(e: KeyboardEvent) {
    if (e.key === 'Escape' && open) { e.stopPropagation(); e.preventDefault(); open = false; }
    if (e.key === 'Enter' && open && shown.length) { e.preventDefault(); const first = shown.find((l) => allowed(l.id)); if (first) pick(first); }
  }
  function outside(e: PointerEvent) { if (open && box && !box.contains(e.target as Node)) open = false; }
</script>

<svelte:window onpointerdown={outside} />
<div class="lic" class:inline bind:this={box} onkeydown={onkey} role="presentation" data-license-picker={current.id}>
  <button class="cur" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${current.short}`} disabled={!!locked} title={locked ?? termsLine(current)} onclick={toggle} data-license-open>
    <b>{current.short}</b><span class="dim">{locked ? 'locked' : '▾'}</span>
  </button>
  {#if current.url}<a class="txt" href={current.url} target="_blank" rel="noopener noreferrer" title={`Official text of ${current.name}`} data-license-text>TEXT ↗</a>{/if}
  {#if open}
    <div class="pop" role="listbox" aria-label={label}>
      <!-- svelte-ignore a11y_autofocus -->
      <input class="find" bind:value={query} placeholder="find a licence: cc by, gpl, public domain…" aria-label="Find a licence" autofocus data-license-find />
      <div class="list">
        {#each groups as g (g.name)}
          <div class="grp">{g.name}</div>
          {#each g.rows as l (l.id)}
            {@const ok = allowed(l.id)}
            <div class="row" class:on={l.id === current.id} class:off={!ok} data-license-row={l.id}>
              <button class="pick" role="option" aria-selected={l.id === current.id} disabled={!ok} title={ok ? l.name : 'the song this came from does not allow it'} onclick={() => pick(l)}>
                <b>{l.short}</b><span class="dim">{termsLine(l)}</span>
              </button>
              {#if l.url}<a href={l.url} target="_blank" rel="noopener noreferrer" title={`Official text of ${l.name}`}>↗</a>{/if}
            </div>
          {/each}
        {:else}<div class="none">No licence matches.</div>{/each}
        {#if !query.trim()}<div class="more">Type to search all {every ? every.length : ''} SPDX licences.</div>{/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .lic { position: relative; display: inline-flex; align-items: center; gap: 6px; min-width: 0; font-family: var(--mono); }
  .cur { display: inline-flex; align-items: center; gap: 8px; height: 24px; padding: 0 8px; border: 1px solid var(--line2); border-radius: 3px; background: var(--ground); color: var(--text); cursor: pointer; font: 11px var(--mono); min-width: 0; }
  .cur b { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cur:disabled { cursor: default; opacity: 0.7; }
  .txt { font: 700 9px var(--mono); letter-spacing: 0.08em; color: var(--muted); text-decoration: none; white-space: nowrap; }
  .txt:hover { color: var(--text); }
  .dim { color: var(--muted); font-size: 10px; }
  .lic.inline { flex-wrap: wrap; }
  .lic.inline .pop { position: static; flex-basis: 100%; width: auto; max-height: 260px; }
  .pop { position: absolute; top: 28px; left: 0; z-index: 60; width: 380px; max-height: 360px; display: flex; flex-direction: column; background: var(--panel); border: 1px solid var(--line2); border-radius: 3px; }
  .find { margin: 8px; padding: 6px 8px; background: var(--ground); border: 1px solid var(--line2); color: var(--text); font: 11px var(--mono); outline: none; }
  .find:focus { border-color: var(--muted); }
  .list { overflow: auto; min-height: 0; padding-bottom: 6px; }
  .grp { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); padding: 8px 10px 4px; }
  .row { display: flex; align-items: center; gap: 6px; padding: 0 10px 0 0; }
  .row.on { background: var(--card); }
  .row a { color: var(--muted); text-decoration: none; font-size: 11px; padding: 0 2px; }
  .row a:hover { color: var(--text); }
  .pick { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 5px 10px; border: 0; background: none; color: var(--text); cursor: pointer; text-align: left; font: 11px var(--mono); }
  .pick:hover:not(:disabled) { background: var(--cell); }
  .pick b { font-weight: 700; }
  .pick:disabled { cursor: default; }
  .row.off { opacity: 0.4; }
  .none, .more { padding: 8px 10px; font-size: 10px; color: var(--muted); }
</style>
