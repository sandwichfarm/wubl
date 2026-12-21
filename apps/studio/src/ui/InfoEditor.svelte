<script lang="ts">
  /**
   * A project's info: the fields people write (title, authors, tags, about) and, below, what the song says about
   * itself (read only). Each field saves when it is left or ENTER is pressed (one undo step per change).
   */
  import { cleanTag, META_LIMITS, type ProjectMeta } from '@wubl/engine';
  import { duration, moduleName, type InfoFields, type SongFacts } from '../project-info.ts';
  import { when } from '../projects.ts';
  import SongLicense from './SongLicense.svelte';

  let { title, authors, tags, about, facts, created, updated, onchange, compact = false, meta }: {
    title: string; authors: readonly string[]; tags: readonly string[]; about: string; facts: SongFacts | undefined;
    created?: number; updated?: number; onchange: (f: InfoFields) => void; compact?: boolean;
    /** The open song's meta: shows its LICENCE row (the projects list knows no licence for closed songs). */
    meta?: ProjectMeta | null;
  } = $props();

  let tagText = $state('');
  const splitNames = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const same = (a: readonly string[], b: readonly string[]) => a.join('\u0000') === b.join('\u0000');

  function addTags(text: string) {
    const add = text.split(/[,\s]+/).map(cleanTag).filter((t) => t && !tags.includes(t));
    tagText = '';
    if (add.length) onchange({ tags: [...tags, ...add] });
  }
  function tagKey(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTags(tagText); }
    else if (e.key === 'Backspace' && !tagText && tags.length) onchange({ tags: tags.slice(0, -1) });
  }
  const enter = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); (e.currentTarget as HTMLElement).blur(); } };
</script>

<div class="info" class:compact>
  <div class="lbl own">YOURS · you and the agent can edit</div>
  <label class="row"><span class="k">TITLE</span>
    <input class="in" value={title} maxlength="80" data-info="title" onkeydown={enter}
      onchange={(e) => { const v = e.currentTarget.value.trim(); if (v && v !== title) onchange({ title: v }); else e.currentTarget.value = title; }} /></label>
  <label class="row"><span class="k">AUTHORS</span>
    <input class="in" value={authors.join(', ')} placeholder="names, separated by commas" data-info="authors" onkeydown={enter}
      onchange={(e) => { const v = splitNames(e.currentTarget.value).slice(0, META_LIMITS.authors); if (!same(v, authors)) onchange({ authors: v }); }} /></label>
  <div class="row"><span class="k">TAGS</span>
    <div class="in tags">
      {#each tags as t (t)}<button class="tag" title={`remove ${t}`} onclick={() => onchange({ tags: tags.filter((x) => x !== t) })}>{t} ×</button>{/each}
      <input class="bare" bind:value={tagText} placeholder={tags.length ? '+ tag' : 'lofi, sketch…'} aria-label="Add a tag" data-info="tags" onkeydown={tagKey} onblur={() => tagText && addTags(tagText)} />
    </div>
  </div>
  <label class="row top"><span class="k">ABOUT</span>
    <textarea class="in" rows={compact ? 2 : 3} maxlength={META_LIMITS.about} value={about} placeholder="a few words about the song" data-info="about" onkeydown={enter}
      onchange={(e) => { if (e.currentTarget.value.trim() !== about) onchange({ about: e.currentTarget.value }); }}></textarea></label>
  {#if meta !== undefined}<SongLicense meta={meta ?? undefined} onchange={(license) => onchange({ license })} />{/if}

  <div class="lbl">FROM THE SONG · kept up to date, read only</div>
  {#if facts}
    <dl class="facts">
      <div><dt>BPM</dt><dd>{Math.round(facts.bpm * 100) / 100}</dd></div>
      <div><dt>SWING</dt><dd>{Math.round(facts.swing * 100)}%</dd></div>
      <div><dt>KEY</dt><dd>{#if facts.key}{facts.key} <span class="dim">brief</span>{:else}<span class="dim">—</span>{/if}</dd></div>
      <div><dt>LENGTH</dt><dd>{duration(facts.seconds)}{#if facts.bars} · {Math.round(facts.bars)} bars{/if}</dd></div>
      <div><dt>TRACKS</dt><dd>{facts.tracks}{#if facts.groups} · {facts.groups} group{facts.groups === 1 ? '' : 's'}{/if} · {facts.returns} returns</dd></div>
      <div><dt>CLIPS</dt><dd>{facts.clips} · {facts.scenes} scene{facts.scenes === 1 ? '' : 's'}</dd></div>
      <div class="wide"><dt>MODULES</dt><dd title={facts.modules.join(', ')}>{facts.modules.length ? facts.modules.slice(0, 3).map(moduleName).join(', ') : '—'}{facts.modules.length > 3 ? ` +${facts.modules.length - 3}` : ''}</dd></div>
      <div><dt>SAMPLES</dt><dd>{facts.samples}</dd></div>
      {#if created}<div><dt>CREATED</dt><dd>{when(created)}</dd></div>{/if}
      {#if updated}<div><dt>UPDATED</dt><dd>{when(updated)}</dd></div>{/if}
    </dl>
  {/if}
</div>

<style>
  .info { display: flex; flex-direction: column; font-family: var(--mono); }
  .lbl { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); padding: 12px 0 4px; }
  .lbl.own { color: var(--text); padding-top: 4px; }
  .row { display: flex; gap: 8px; align-items: center; padding: 3px 0; }
  .row.top { align-items: flex-start; }
  .row.top .k { padding-top: 6px; }
  .k { font: 600 9px var(--mono); letter-spacing: 0.1em; color: var(--muted); width: 72px; flex-shrink: 0; }
  .in { flex: 1; min-width: 0; background: var(--ground); border: 1px solid var(--line2); color: var(--text); font: 11px var(--mono); padding: 5px 7px; resize: none; }
  .in:focus-within, .in:focus { border-color: var(--muted); outline: none; }
  .tags { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; padding: 3px 5px; }
  .tag { font: 600 9px var(--mono); padding: 2px 5px; border-radius: 2px; background: var(--line); color: var(--soft); border: 0; }
  .tag:hover { color: var(--pink); }
  .bare { flex: 1; min-width: 60px; border: 0; background: transparent; color: var(--text); font: 11px var(--mono); padding: 2px; outline: none; }
  .facts { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 12px; }
  .facts div { display: flex; gap: 8px; align-items: baseline; padding: 3px 0; min-width: 0; }
  .facts .wide { grid-column: span 2; }
  dt { font: 600 9px var(--mono); letter-spacing: 0.1em; color: var(--muted); width: 72px; flex-shrink: 0; }
  dd { margin: 0; font: 500 11px var(--mono); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dim { color: var(--muted); }
</style>
