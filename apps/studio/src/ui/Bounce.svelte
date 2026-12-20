<script lang="ts">
  import { untrack } from 'svelte';
  import { PPQ, TICKS_PER_BAR } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';
  import { bounceTarget } from '../audio-clips.ts';
  import { liveControl } from './live-control.ts';

  /** BOUNCE TO AUDIO (⌘B, right-click a clip or track): render with the export renderer into a new audio clip. */
  let { store }: { store: Store } = $props();
  const hidden = $derived(!!store.bounceDialog?.hidden);
  $effect(() => {
    if (hidden) return;
    untrack(() => store.overlay++);
    return () => untrack(() => store.overlay--);
  });

  const seed = untrack(() => store.bounceDialog!);
  type What = 'clip' | 'scene' | 'loop';
  let what = $state<What>(seed.what);
  /** scene/loop: one track, or -1 for every track. clip: always the clip's track. */
  /** Opened on a track (its menu, ⌘B): scene/loop bounce that track alone; pick EVERY TRACK for the mix. */
  let only = $state<number>(seed.track);
  let tap = $state<'post-fx' | 'post-fader'>('post-fx');
  let tailBars = $state(0);
  let busy = $state(false);
  let result = $state<string | null>(null);

  const p = $derived(store.project);
  const clip = $derived(p.tracks[seed.track]?.slots[seed.slot] ?? null);
  const loop = $derived(store.arrangement.loop);
  const hasLoop = $derived(loop.endTick > loop.startTick);
  const row = $derived(what === 'loop' ? store.scene : seed.slot);
  const track = $derived(what === 'clip' ? seed.track : only);
  /** Every empty slot, as INTO choices; the default is the store's (first empty track, same row). */
  const empties = $derived(p.tracks.flatMap((t, i) => t.slots.map((c, s) => (c ? null : { track: i, slot: s }))).filter((x): x is { track: number; slot: number } => !!x));
  let into = $state<string>('');
  $effect(() => {
    const d = bounceTarget(p, row);
    if (!into || !empties.some((e) => `${e.track}:${e.slot}` === into)) into = typeof d === 'string' ? '' : `${d.track}:${d.slot}`;
  });
  const tailSeconds = $derived(((tailBars * TICKS_PER_BAR) / PPQ) * (60 / p.bpm));
  const can = $derived(!busy && !!into && (what !== 'clip' || !!clip) && (what !== 'loop' || hasLoop));

  function setWhat(w: What) {
    what = w;
    if (w === 'clip') { only = seed.track; tap = 'post-fx'; }
    else if (only === -1) tap = 'post-fader';
  }
  function setOnly(i: number) { only = i; tap = i === -1 ? 'post-fader' : 'post-fx'; }

  async function go() {
    if (!can || store.renderBlocks()) return;
    const [ti, si] = into.split(':').map(Number) as [number, number];
    busy = true;
    result = null;
    const r = await store.bounce({
      what, tap, tail: Math.min(30, tailSeconds), into: { track: ti, slot: si },
      ...(what === 'clip' ? { track: seed.track, slot: seed.slot } : track >= 0 ? { track } : {}),
      ...(what === 'scene' ? { row: seed.slot } : {}),
    });
    busy = false;
    if (r.ok) {
      result = `→ ${p.tracks[r.track]?.name ?? r.track + 1} · slot ${r.slot + 1} · ${r.seconds.toFixed(1)} s`;
    } else result = `! ${r.reason}`;
    if (hidden) {
      if (r.ok) store.flash(`bounce ${result}`);
      store.bounceDialog = null;
    }
  }
  const close = () => { store.bounceDialog = busy ? { ...seed, hidden: true } : null; };
  function onkey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Enter' && e.target === box) { e.preventDefault(); if (result?.startsWith('→')) close(); else void go(); }
  }
  const name = (i: number) => p.tracks[i]?.name ?? `${i + 1}`;
  let box = $state<HTMLDivElement>();
  $effect(() => { void busy; if (!hidden) box?.focus(); });
</script>

<svelte:window onkeydowncapture={(e) => { if (!hidden && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }} />
<div class="scrim" role="presentation" {hidden} onpointerdown={close}></div>
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="bounce" role="dialog" aria-label="Bounce to audio" {hidden} tabindex="-1" bind:this={box} onkeydown={onkey} data-bounce-dialog>
  <div class="top"><span class="lbl">BOUNCE TO AUDIO</span><span class="lbl">⌘B</span></div>
  <div class="opt"><span>WHAT</span><span class="seg" data-bounce-what>
    <button class:on={what === 'clip'} data-v="clip" disabled={!clip} title={clip ? `${clip.name} on ${name(seed.track)}` : 'no clip in that slot'} onclick={() => setWhat('clip')}>CLIP</button>
    <button class:on={what === 'scene'} data-v="scene" title={`scene row ${seed.slot + 1}`} onclick={() => setWhat('scene')}>SCENE ROW</button>
    <button class:on={what === 'loop'} data-v="loop" disabled={!hasLoop} title={hasLoop ? `bars ${loop.startTick / TICKS_PER_BAR + 1}–${loop.endTick / TICKS_PER_BAR + 1}` : 'draw the loop brace on the timeline first'} onclick={() => setWhat('loop')}>TIMELINE LOOP</button>
  </span></div>
  <div class="opt"><span>TRACK</span>
    {#if what === 'clip'}
      <span class="seg"><button class="on" style:--c={p.tracks[seed.track]?.color}>{name(seed.track)}{clip ? ` · ${clip.name}` : ''}</button></span>
    {:else}
      <select data-bounce-track value={String(only)} onchange={(e) => setOnly(Number((e.currentTarget as HTMLSelectElement).value))}>
        <option value="-1">EVERY TRACK</option>
        {#each p.tracks as t, i (t.id)}<option value={String(i)}>{t.name}</option>{/each}
      </select>
    {/if}
  </div>
  <div class="opt"><span>TAP</span><span class="seg" data-bounce-tap>
    <button class:on={tap === 'post-fx'} data-v="post-fx" title="The track's chain output, before its fader" onclick={() => (tap = 'post-fx')}>POST-FX</button>
    <button class:on={tap === 'post-fader'} data-v="post-fader" title="After volume, pan, mute and solo" onclick={() => (tap = 'post-fader')}>POST-FADER</button>
  </span></div>
  <div class="opt"><span>TAIL</span><span class="seg" data-bounce-tail>
    {#each [0, 1, 2] as b (b)}<button class:on={tailBars === b} data-v={b} onclick={() => (tailBars = b)}>{b === 0 ? '0' : `${b} BAR${b > 1 ? 'S' : ''}`}</button>{/each}
  </span></div>
  <div class="opt"><span>INTO</span>
    <select data-bounce-into bind:value={into}>
      {#if !into}<option value="">choose an empty slot…</option>{/if}
      {#each empties as e (`${e.track}:${e.slot}`)}<option value={`${e.track}:${e.slot}`}>{name(e.track)} · slot {e.slot + 1}</option>{/each}
    </select>
  </div>
  <div class="foot">
    <span class="meta" data-bounce-result>
      {#if busy}{store.liveRender ? `rendering ${store.renderPercent}%…` : 'working…'}{:else if result}{result}{:else}same renderer as EXPORT, so it sounds identical{/if}
    </span>
    {#if busy}
      <button class="hot" data-bounce-hide onclick={close}>HIDE</button>
      {#if store.liveRender}<button data-bounce-cancel onclick={() => store.cancelRender()}>CANCEL BOUNCE</button>{/if}
    {:else if result?.startsWith('→')}
      <button class="hot" onclick={close}>DONE</button>
    {:else}
      <button class="hot" data-bounce-go {...liveControl(store)} disabled={!can} onclick={() => void go()}>BOUNCE</button>
    {/if}
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 40; }
  .bounce { position: fixed; z-index: 41; left: 50%; top: 120px; transform: translateX(-50%); width: 440px; background: var(--panel); border: 1px solid var(--line2); outline: none; }
  .top { display: flex; justify-content: space-between; padding: 10px 12px 6px; }
  .lbl { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .opt { display: flex; justify-content: space-between; align-items: center; gap: 10px; min-height: 30px; padding: 2px 12px; font: 700 11px var(--mono); }
  .seg { display: flex; gap: 3px; }
  button { background: transparent; border: 1px solid var(--line2); color: var(--text); font: 700 10px var(--mono); padding: 4px 7px; }
  button.on { background: var(--text); color: #0a0a0c; }
  button:disabled { opacity: 0.4; }
  select { max-width: 240px; height: 24px; background: var(--card); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 700 10px var(--mono); padding: 0 4px; }
  .hot { flex-shrink: 0; background: var(--orange); border-color: var(--orange); color: #0a0a0c; padding: 6px 10px; }
  .foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 10px 12px; margin-top: 4px; border-top: 1px solid var(--line); }
  .meta { color: var(--muted); font: 400 10px var(--mono); min-width: 0; }
</style>
