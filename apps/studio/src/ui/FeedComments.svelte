<script lang="ts">
  /**
   * The selected card's comments, in timeline order: a time seeks there, and the one the playhead is at is marked.
   * The composer below takes the playhead's time when typing starts (frozen, so the comment lands where it was meant),
   * or the whole song. Signed out it offers SIGN IN instead.
   */
  import type { FeedModel } from '../nostr/feed.svelte.ts';
  import type { Sent } from '../nostr/feed-posts.ts';
  import { openSignIn } from '../nostr/account.svelte.ts';
  import { commentPosition } from '../nostr/feed-items.ts';
  import { playable } from '../nostr/preview-window.ts';
  import { duration as clock } from '../project-info.ts';
  import { colourOf, currentOf, timeline, when } from './feed-view.ts';
  import { MOD } from './clipboard.ts';
  import Avatar from './Avatar.svelte';

  let { model }: { model: FeedModel } = $props();

  const item = $derived(model.item);
  const a = $derived(model.audition);
  const said = $derived(timeline(item ? model.contexts[item.key]?.comments ?? [] : []));
  const length = $derived(item ? model.duration(item) : undefined);
  const timeable = $derived(!!item && playable(item.play));
  /** Seconds at the playhead while this card plays or is paused. */
  const now = $derived(item && timeable && a.revision === item.play.revision && (a.playing || a.paused) && length ? a.progress * length : undefined);
  const current = $derived(currentOf(said, now));

  let draft = $state('');
  let frozen = $state<number>();
  let whole = $state(false);
  let posting = $state(false);
  let sent = $state<Sent | null>(null);
  let field = $state<HTMLTextAreaElement>();
  const at = $derived(whole || !timeable ? undefined : frozen ?? now);
  const position = $derived(at === undefined ? undefined : commentPosition(at, length));

  // Another card: a fresh composer.
  $effect(() => { void item?.key; draft = ''; frozen = undefined; whole = false; sent = null; });

  function type(text: string) {
    if (!draft.trim() && text.trim()) frozen = now;
    if (!text.trim()) frozen = undefined;
    draft = text;
  }
  async function post() {
    const text = draft.trim();
    if (!item || !text || posting) return;
    posting = true;
    sent = await model.comment(item, text, position);
    posting = false;
    if (sent.ok) { draft = ''; frozen = undefined; }
    // POST disabled itself while sending: focus back in the composer, not on the page.
    field?.focus();
  }
  function onkey(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void post(); }
  }
</script>

<div class="panel" data-feed-comments-panel={item?.key ?? ''}>
  <span class="lb">COMMENTS{item ? ` · ${item.title}` : ''}</span>
  {#if !item}
    <p class="dim">Select a card to read what was said about it.</p>
  {:else}
    <ol class="said" data-count={said.length}>
      {#each said as c (c.id)}
        <li class:now={c.id === current} data-feed-comment={c.id} data-current={c.id === current}>
          <Avatar picture={c.picture} label={c.author} size={18} />
          <div class="body">
            <span class="who"><b style:color={colourOf(c.pubkey)}>{c.author}</b>
              {#if c.position !== undefined && timeable}
                <button class="t" onclick={() => void model.playAt(item, c.position ?? 0)} aria-label={`Play from ${clock(c.position)}`} data-feed-seek={c.position}>{clock(c.position)}</button>
              {/if}
              <span class="ago">{when(c.createdAt)}</span></span>
            <span class="text">{c.text}</span>
          </div>
        </li>
      {:else}
        <li class="none">No comments yet.</li>
      {/each}
    </ol>

    {#if model.owner}
      <form class="composer" onsubmit={(e) => { e.preventDefault(); void post(); }} data-feed-composer={item.key}>
        <span class="lb at" data-position={position ?? ''}>{position === undefined ? 'WHOLE SONG' : `AT ${clock(position)} · PLAYHEAD`}</span>
        <textarea bind:this={field} rows="3" value={draft} oninput={(e) => type(e.currentTarget.value)} onkeydown={onkey} placeholder="Say something about it" aria-label="Comment" maxlength="500" data-feed-draft></textarea>
        <div class="row">
          <button type="button" class="tog" class:on={whole || !timeable} aria-pressed={whole || !timeable} disabled={!timeable} onclick={() => { whole = !whole; }} data-feed-whole>
            <span class="sq"></span>WHOLE SONG</button>
          {#if sent}<span class="sent" class:bad={!sent.ok} title={sent.text}>{sent.text}</span>{/if}
          <button class="post" disabled={!draft.trim() || posting} title={`Post (${MOD}↩)`} data-feed-post>{posting ? 'POSTING…' : 'POST'} <span class="kb">{MOD}↩</span></button>
        </div>
      </form>
    {:else}
      <p class="out">sign in to react or comment <button class="sec" onclick={openSignIn} data-feed-signin>SIGN IN</button></p>
    {/if}
  {/if}
</div>

<style>
  .panel { height: 100%; min-height: 0; box-sizing: border-box; display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; background: var(--panel); }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dim, .none { margin: 0; font: 11px var(--mono); color: var(--muted); }
  .said { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }
  .said li { display: flex; gap: 8px; padding: 8px 6px; border-bottom: 1px solid #1A1A20; border-left: 2px solid transparent; }
  .said li.now { background: #16161B; border-left-color: var(--orange); }
  .body { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .who { display: flex; align-items: baseline; gap: 8px; font: 12px var(--sans); }
  .t { background: none; border: 0; padding: 0; color: var(--text); font: 11px var(--mono); cursor: pointer; }
  .t:hover { color: var(--orange); }
  .ago { font: 10px var(--mono); color: var(--muted); }
  .text { font: 13px/1.4 var(--sans); overflow-wrap: anywhere; }
  .composer { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--line); padding-top: 10px; }
  .at { color: var(--text); }
  textarea { resize: none; box-sizing: border-box; width: 100%; background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; color: var(--text); font: 13px/1.4 var(--sans); padding: 6px 8px; }
  textarea:focus { outline: none; border-color: var(--muted); }
  .row { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .tog { display: flex; align-items: center; gap: 6px; background: none; border: 0; padding: 0; color: var(--muted); font: 600 10px var(--mono); letter-spacing: 0.12em; cursor: pointer; }
  .tog.on { color: var(--text); }
  .tog:disabled { cursor: default; opacity: 0.6; }
  .sq { width: 7px; height: 7px; border: 1px solid currentColor; box-sizing: border-box; }
  .tog.on .sq { background: currentColor; }
  .sent { flex: 1; min-width: 0; font: 10px var(--mono); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sent.bad { color: var(--pink); }
  .post { margin-left: auto; height: 26px; padding: 0 12px; border: 0; border-radius: 3px; background: var(--text); color: var(--ground); font: 800 11px var(--mono); cursor: pointer; }
  .post:disabled { opacity: 0.4; cursor: default; }
  .kb { font-weight: 400; opacity: 0.7; }
  .out { margin: 0; display: flex; align-items: center; gap: 10px; font: 11px var(--mono); color: var(--muted); border-top: 1px solid var(--line); padding-top: 10px; }
  .sec { height: 24px; padding: 0 10px; border: 1px solid var(--line2); border-radius: 3px; background: none; color: var(--text); font: 800 10px var(--mono); cursor: pointer; }
</style>
