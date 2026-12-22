<script lang="ts">
  /**
   * One FEED card, unboxed: a header line (avatar, name, what they did, when, the type), then a player for a song or
   * mix, one line for a comment, or a compact row for anything else; then quiet text actions and one line of outcome.
   */
  import type { Store } from '../state.svelte.ts';
  import type { FeedItem } from '../nostr/feed-items.ts';
  import type { FeedModel } from '../nostr/feed.svelte.ts';
  import { openSignIn } from '../nostr/account.svelte.ts';
  import { playable } from '../nostr/preview-window.ts';
  import { actionLabel } from '../nostr/feed-open.ts';
  import { duration as clock } from '../project-info.ts';
  import { glyphOf, headline, short, tagOf, when } from './feed-view.ts';
  import Avatar from './Avatar.svelte';
  import FeedPlayer from './FeedPlayer.svelte';

  let { item, model, store }: { item: FeedItem; model: FeedModel; store: Store } = $props();

  const ctx = $derived(model.contexts[item.key]);
  const note = $derived(model.notes[item.key]);
  const selected = $derived(model.selected === item.key);
  const player = $derived(item.type === 'songs' || item.type === 'mixes');
  const c = $derived(item.comment);
  const action = $derived(actionLabel(item, (store.selectedTrack?.name ?? 'track').toUpperCase()));
  const busy = $derived(model.busy === item.key);
  const g = $derived(glyphOf(item));
  const active = $derived(model.audition.revision === item.play.revision);
  const comments = $derived(ctx?.comments.length ?? 0);
</script>

<article class="item" class:sel={selected} aria-current={selected} data-feed-item={item.key} data-feed-type={item.type}>
  <header class="head">
    <Avatar picture={item.picture} label={item.author} size={18} />
    {#if c}
      <span class="line"><b>{item.author}</b> <span class="dim">on</span> <b>{c.root?.title ?? item.title}</b>{#if c.root}<span class="dim">{` by ${c.root.author}`}</span>{/if}<span class="dim mono">{` · ${when(item.createdAt)}`}</span></span>
    {:else}
      <span class="line"><b>{item.author}</b> <span class="dim mono">{headline(item)}</span></span>
    {/if}
    <span class="tag">{tagOf(item.type)}</span>
  </header>

  {#if player}
    <FeedPlayer {item} {model} />
  {:else if c}
    <p class="said">
      {#if c.position !== undefined && c.root && playable(item.play)}
        <button class="at" onclick={() => void model.playAt(item, c.position ?? 0)} aria-label={`Play ${c.root.title} from ${clock(c.position)}`} data-feed-play={item.key}>▶ {clock(c.position)}</button>
      {/if}
      <button class="text" onclick={() => model.select(item.key)}>{c.text}</button>
    </p>
  {:else}
    <div class="row">
      <span class="glyph" style:background={g.c}>{g.g}</span>
      <button class="text" onclick={() => model.select(item.key)}><b class="name">{item.title}</b><span class="dim mono">{item.meta.join(' · ')}</span></button>
    </div>
  {/if}

  <div class="acts">
    <button class="q" class:on={ctx?.reacted} onclick={() => { model.select(item.key); void model.react(item); }} aria-label={`React to ${item.title}`} data-feed-react={item.key} data-reacted={!!ctx?.reacted}>♥ {ctx?.reactions ?? 0}</button>
    <button class="q" disabled={!item.lightning} title={item.lightning ? `Zap ${item.author}` : `${item.author} has no lightning address`} onclick={() => model.zap(item)} data-feed-zap={item.key}>⚡ {short(ctx?.sats ?? 0)}</button>
    <button class="q" onclick={() => model.select(item.key)} data-feed-comments={item.key}>{player || c ? `${comments} ${comments === 1 ? 'comment' : 'comments'}` : `◦ ${comments}`}</button>
    {#if !player && !c && playable(item.play)}
      <button class="q" onclick={() => model.listen(item)} data-feed-play={item.key} data-active={active}>{active && model.audition.playing ? '❚❚ PAUSE' : '▶ PLAY'}</button>
    {/if}
    {#if action}
      <button class="q" disabled={busy} title="Fetch every file, check every hash, then add it" onclick={() => void model.act(item)} data-feed-act={item.key}>{busy ? 'CHECKING…' : action}</button>
    {/if}
    {#if item.song}
      <span class="made">made in wubl</span>
      <button class="q" disabled={busy} title={item.pubkey === model.owner ? 'Open its project' : 'Fetch every file, check every hash, then open it as a new project'} onclick={() => void model.openProject(item)} data-feed-open={item.key}>{busy ? 'FETCHING…' : 'OPEN PROJECT ↗'}</button>
    {/if}
  </div>
  {#if note}
    <p class="note" class:bad={!note.ok} title={note.text} data-feed-note={item.key}>{note.text}{#if !note.ok && !model.owner} <button class="q in" onclick={openSignIn} data-feed-signin>SIGN IN</button>{/if}</p>
  {/if}
</article>

<style>
  .item { display: flex; flex-direction: column; gap: 10px; padding: 14px 18px; border-bottom: 1px solid #1A1A20; }
  .item.sel { background: #101014; }
  .head { display: flex; align-items: center; gap: 8px; min-width: 0; font: 13px var(--sans); }
  .line { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dim { color: var(--muted); }
  .mono { font: 11px var(--mono); }
  .tag { flex-shrink: 0; font: 600 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .said { margin: 0; display: flex; align-items: baseline; gap: 10px; min-width: 0; font: 14px/1.4 var(--sans); }
  .at { flex-shrink: 0; background: none; border: 0; padding: 0; color: var(--orange); font: 600 11px var(--mono); cursor: pointer; }
  .text { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; align-items: flex-start; background: none; border: 0; padding: 0; color: var(--text); font: inherit; text-align: left; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .said .text { display: block; }
  .row { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .glyph { width: 28px; height: 28px; flex-shrink: 0; border-radius: 3px; display: grid; place-items: center; color: var(--ground); font: 800 10px var(--mono); }
  .name { font: 700 14px var(--sans); }
  .acts { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  .q { background: none; border: 0; padding: 0; color: var(--muted); font: 11px var(--mono); letter-spacing: 0.06em; cursor: pointer; }
  .q:hover:not(:disabled) { color: var(--text); }
  .q.on { color: var(--pink); }
  .q:disabled { opacity: 0.45; cursor: default; }
  .made { font: 10px var(--mono); color: var(--muted); letter-spacing: 0.06em; margin-left: auto; }
  .note { margin: 0; font: 10px var(--mono); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .note.bad { color: var(--pink); }
  .in { color: var(--text); margin-left: 8px; }
</style>
