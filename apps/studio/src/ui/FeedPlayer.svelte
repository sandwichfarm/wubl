<script lang="ts">
  /**
   * A song or mix card's player: cover, play/pause, title and facts, then the waveform (played part orange) with a
   * playhead, and one dot per timed comment under it. While it plays, the comment the playhead just passed shows as a
   * chip for 3 s; hovering a dot shows that one. Click or drag on the waveform to seek.
   */
  import type { FeedItem } from '../nostr/feed-items.ts';
  import type { FeedComment } from '../nostr/feed-context.ts';
  import type { FeedModel } from '../nostr/feed.svelte.ts';
  import { playable } from '../nostr/preview-window.ts';
  import { duration as clock } from '../project-info.ts';
  import { colourOf } from './feed-view.ts';
  import Avatar from './Avatar.svelte';
  import DiscoverChart from './DiscoverChart.svelte';

  let { item, model }: { item: FeedItem; model: FeedModel } = $props();

  const CHIP_S = 3;
  const a = $derived(model.audition);
  const can = $derived(playable(item.play));
  const thumb = $derived(model.previews.values.get(item.play.revision));
  const peaks = $derived(thumb?.kind === 'audio' && thumb.peaks ? thumb : null);
  const active = $derived(a.revision === item.play.revision);
  const length = $derived(model.duration(item));
  let seek = $state<number>();
  const at = $derived(seek ?? (active ? a.progress : 0));
  const timed = $derived((model.contexts[item.key]?.comments ?? []).filter((c): c is FeedComment & { position: number } => c.position !== undefined));
  const now = $derived(active && a.playing && length ? a.progress * length : undefined);
  let hovered = $state<FeedComment | null>(null);
  // The newest-in-time comment the playhead passed in the last 3 s: derived from the playhead, so seeking moves it too.
  const passing = $derived(now === undefined ? null : timed.filter((c) => now - c.position >= 0 && now - c.position < CHIP_S).at(-1) ?? null);
  const chip = $derived(hovered ?? passing);
  const loading = $derived(active && !a.playing && !a.paused);
  const label = $derived(active && a.playing ? 'Pause' : active && a.paused ? 'Resume' : loading ? 'Cancel' : 'Play');

  function scrub(fraction: number) {
    seek = undefined;
    void model.scrub(item, fraction);
  }
  const left = (c: { position: number }) => `${Math.min(100, (c.position / (length ?? 1)) * 100)}%`;
</script>

<div class="player" data-feed-player={item.key} data-playing={active && a.playing} data-paused={active && a.paused}>
  <div class="top">
    {#if item.image}<img class="cover" src={item.image} alt="" referrerpolicy="no-referrer" loading="lazy" />{:else}<span class="cover solid"></span>{/if}
    {#if can}
      <button class="pp" aria-label={`${label} ${item.title}`} title={label} onclick={() => model.listen(item)}
        data-feed-play={item.key} data-active={active}>
        {#if loading}…{:else}
          <svg width="12" height="12" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
            {#if active && a.playing}<rect x="2" y="1" width="3.5" height="12" /><rect x="8.5" y="1" width="3.5" height="12" />{:else}<path d="M3 1 13 7 3 13Z" />{/if}
          </svg>
        {/if}
      </button>
    {/if}
    <span class="what">
      <b class="name">{item.title}</b>
      <span class="meta">{[...item.meta, length ? clock(length) : ''].filter(Boolean).join(' · ')}</span>
    </span>
  </div>

  {#if can}
    <div class="wave" data-feed-wave={peaks ? peaks.source : 'none'}>
      {#if peaks}
        <DiscoverChart data={peaks} color="#34343C" />
        <span class="played" style:clip-path={`inset(0 ${100 - at * 100}% 0 0)`}><DiscoverChart data={peaks} color="#FF6B1A" /></span>
      {:else}
        <span class="flat"></span><span class="hint">{thumb?.kind === 'error' ? thumb.message : '▶ to load the waveform'}</span>
      {/if}
      {#if active || seek !== undefined}<span class="head" style:left={`${at * 100}%`} data-feed-playhead={at.toFixed(3)}></span>{/if}
      <input type="range" min="0" max="1000" step="1" value={Math.round(at * 1000)} aria-label={`Play ${item.title} from this position`}
        aria-valuetext={length ? clock(at * length) : `${Math.round(at * 100)}%`} title="Play from here" data-feed-scrub={item.key}
        oninput={(e) => { seek = e.currentTarget.valueAsNumber / 1000; }}
        onpointercancel={() => { seek = undefined; }}
        onchange={(e) => scrub(e.currentTarget.valueAsNumber / 1000)} />
    </div>
    <div class="marks" class:lane={!!length && timed.length > 0}>
      {#each length ? timed : [] as c (c.id)}
        <button class="dot" style:left={left(c)} style:background={colourOf(c.pubkey)} aria-label={`${c.author} at ${clock(c.position)}: ${c.text}`}
          onpointerenter={() => { hovered = c; }} onpointerleave={() => { hovered = null; }} onfocus={() => { hovered = c; }} onblur={() => { hovered = null; }}
          onclick={() => void model.playAt(item, c.position)} data-feed-marker={c.id} data-position={c.position}></button>
      {/each}
      {#if length && chip?.position !== undefined}
        {@const late = chip.position / length > 0.5}
        <!-- In the second half it hangs left from its dot, so it never runs past the card. -->
        <span class="chip" class:late style:left={late ? undefined : left({ position: chip.position })}
          style:right={late ? `${100 - (chip.position / length) * 100}%` : undefined} data-feed-chip={chip.id}>
          <Avatar picture={chip.picture} label={chip.author} size={14} /><b>{chip.author}</b><span>{chip.text}</span>
        </span>
      {/if}
    </div>
  {/if}
</div>

<style>
  .player { display: flex; flex-direction: column; gap: 8px; }
  .top { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .cover { width: 56px; height: 56px; flex-shrink: 0; border-radius: 3px; object-fit: cover; }
  .solid { background: var(--orange); }
  .pp { width: 32px; height: 32px; flex-shrink: 0; border-radius: 50%; border: 0; background: var(--text); color: var(--ground); display: grid; place-items: center; cursor: pointer; font: 700 12px var(--mono); }
  .pp:hover { background: var(--orange); }
  .what { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .name { font: 700 18px/1.15 var(--sans); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { font: 10px var(--mono); letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); }
  .wave { position: relative; height: 34px; }
  .played { position: absolute; inset: 0; pointer-events: none; }
  .flat { position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: #34343C; }
  .hint { position: absolute; right: 0; top: 0; font: 10px var(--mono); color: var(--muted); }
  .head { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--text); pointer-events: none; }
  input[type="range"] { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; padding: 0; opacity: 0; cursor: crosshair; }
  .wave:has(input:focus-visible) { outline: 1px solid var(--orange); }
  .marks { position: relative; height: 8px; }
  /* Room for the chip under the dots, kept while there are any, so the actions below never move or hide. */
  .marks.lane { height: 32px; }
  .dot { position: absolute; top: 1px; width: 6px; height: 6px; margin-left: -3px; padding: 0; border: 0; border-radius: 50%; cursor: pointer; }
  .dot:hover, .dot:focus-visible { outline: 1px solid var(--text); }
  .chip { position: absolute; top: 10px; z-index: 1; transform: translateX(-8px); max-width: min(420px, 70%); display: flex; align-items: center; gap: 6px;
    padding: 3px 8px; background: var(--card); border: 1px solid var(--line2); border-radius: 3px; font: 12px var(--sans); white-space: nowrap; overflow: hidden; pointer-events: none; }
  .chip.late { transform: translateX(8px); }
  .chip span { overflow: hidden; text-overflow: ellipsis; color: #c9c9d2; }
</style>
