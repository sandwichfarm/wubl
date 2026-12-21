<script lang="ts">
  /**
   * PROFILE's LATEST: their newest note (kind 1, not a reply) and article (kind 30023), as plain text. READ leaves
   * wubl for njump.me, which shows any Nostr event; one line says so before it opens.
   */
  import type { PersonView } from '../nostr/person-read.ts';
  import { ago } from '../nostr/discover-ui.ts';

  let { view }: { view: PersonView } = $props();
  let leaving = $state<{ what: 'note' | 'article'; url: string } | null>(null);

  async function link(what: 'note' | 'article') {
    const n = await import('nostr-tools/nip19');
    const url = what === 'note' && view.note ? `https://njump.me/${n.neventEncode({ id: view.note.id, author: view.pubkey, relays: view.note.relays })}`
      : view.article ? `https://njump.me/${n.naddrEncode({ kind: 30023, pubkey: view.pubkey, identifier: view.article.identifier, relays: view.article.relays })}` : '';
    if (url) leaving = { what, url };
  }
  const where = (relays: string[]) => `found on ${relays.length || 'their'} relay${relays.length === 1 ? '' : 's'}`;
</script>

{#snippet leave(what: 'note' | 'article')}
  {#if leaving?.what === what}
    <div class="leave" role="status" data-profile-leaving={what}>
      <span>Leaving wubl for njump.me</span>
      <a class="go" href={leaving.url} target="_blank" rel="noopener noreferrer" onclick={() => { leaving = null; }} data-profile-leave-go>OPEN</a>
      <button class="mini" onclick={() => { leaving = null; }}>CANCEL</button>
    </div>
  {:else}
    <button class="mini" onclick={() => void link(what)} data-profile-read={what}>READ ↗</button>
  {/if}
{/snippet}

<div class="latest" data-profile-latest>
  <span class="lb">Latest</span>
  <div class="cards">
    <article class="c" class:none={!view.note} data-profile-note={view.note?.id ?? ''}>
      <div class="hd"><span class="lb on">Note</span>{#if view.note}<span class="when">{ago(view.note.createdAt)}</span>{/if}</div>
      {#if view.note}
        <p class="text note-text">{view.note.text}</p>
        <div class="ft">{#if leaving?.what !== 'note'}<span class="where">{where(view.note.relays)}</span>{/if}{@render leave('note')}</div>
      {:else}<p class="where empty">{view.latest.done ? `none found on ${view.latest.answered} relays` : 'looking…'}</p>{/if}
    </article>
    <article class="c" class:none={!view.article} data-profile-article={view.article?.identifier ?? ''}>
      <div class="hd"><span class="lb on">Article</span>{#if view.article}<span class="when">{ago(view.article.createdAt)} · {view.article.minutes} min</span>{/if}</div>
      {#if view.article}
        <b class="title">{view.article.title}</b>
        <p class="text summary">{view.article.summary}</p>
        <div class="ft">{#if leaving?.what !== 'article'}<span class="where">{where(view.article.relays)}</span>{/if}{@render leave('article')}</div>
      {:else}<p class="where empty">{view.latest.done ? `none found on ${view.latest.answered} relays` : 'looking…'}</p>{/if}
    </article>
  </div>
</div>

<style>
  .latest { display: flex; flex-direction: column; gap: 8px; padding: 16px 16px 4px; }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; }
  .lb.on { color: var(--text); }
  .cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .c { background: var(--card); border-radius: 3px; padding: 14px; display: flex; flex-direction: column; gap: 10px; min-height: 150px; min-width: 0; }
  .c.none { background: none; border: 1px dashed var(--line2); }
  .hd, .ft { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .ft { margin-top: auto; }
  .when, .where { font: 10px var(--mono); color: var(--muted); white-space: nowrap; }
  .empty { margin: auto 0; }
  .title { font-size: 18px; line-height: 1.2; overflow-wrap: anywhere; }
  .text { margin: 0; font-size: 14px; line-height: 1.5; white-space: pre-line; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; }
  .note-text { -webkit-line-clamp: 5; line-clamp: 5; }
  .summary { color: #c9c9d2; font-size: 13px; -webkit-line-clamp: 3; line-clamp: 3; }
  .mini { border: 1px solid var(--line2); border-radius: 2px; background: none; color: var(--text); font: 700 10px var(--mono); padding: 4px 8px; cursor: pointer; white-space: nowrap; }
  .leave { display: flex; align-items: center; gap: 8px; margin-left: auto; font: 10px var(--mono); color: var(--muted); white-space: nowrap; }
  .go { border-radius: 2px; background: var(--text); color: var(--ground); font: 800 10px var(--mono); padding: 4px 8px; text-decoration: none; }
</style>
