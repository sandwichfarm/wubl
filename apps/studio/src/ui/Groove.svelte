<script lang="ts">
  import { SCENES, TICKS_PER_BAR, TRACKS } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';
  import Meter from './Meter.svelte';

  let { store }: { store: Store } = $props();
  let renaming = $state<{ kind: 'track' | 'scene'; i: number } | null>(null);

  const fmtVol = (v: number) => (v <= -70 ? '-inf' : v.toFixed(1));
  const fmtPan = (p: number) => (Math.abs(p) < 0.01 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 50)}`);
  const kindOf = (i: number) => {
    const e = store.project.tracks[i]?.editor;
    return e === 'tracker' ? 'TRK' : e === 'steps' ? 'STP' : e === 'roll' ? 'ROLL' : '';
  };

  function select(track: number, scene: number) {
    if (store.track !== track) { store.deviceSlot = 0; store.page = 0; }
    store.track = track;
    store.scene = scene;
  }

  function cellClick(track: number, slot: number, e: MouseEvent) {
    select(track, slot);
    const has = !!store.project.tracks[track]?.slots[slot];
    if (e.detail >= 2) {
      if (!has) store.createClip(track, slot);
      store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true } }));
      store.focus = 'bottom';
      return;
    }
    if (has) store.launch(track, slot);
  }

  $effect(() => {
    store.keyHandlers.centre = (e) => {
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'ArrowRight') { select((store.track + (k === 'ArrowRight' ? 1 : -1) + TRACKS) % TRACKS, store.scene); return true; }
      if (k === 'ArrowUp' || k === 'ArrowDown') { select(store.track, (store.scene + (k === 'ArrowDown' ? 1 : -1) + SCENES) % SCENES); return true; }
      if (k === 'Enter') {
        if (e.shiftKey) store.launchScene(store.scene);
        else if (!store.selectedClip) store.createClip();
        else store.launch(store.track, store.scene);
        return true;
      }
      if (k === 'N' && e.shiftKey) { store.createClip(); return true; }
      if (k === 'Backspace' || k === 'Delete') { store.setClip(store.track, store.scene, null); return true; }
      if (k === 'F2') { renaming = { kind: 'track', i: store.track }; return true; }
      return false;
    };
    return () => { delete store.keyHandlers.centre; };
  });

  function commit(e: Event) {
    const v = (e.currentTarget as HTMLInputElement).value;
    if (renaming?.kind === 'track') store.renameTrack(renaming.i, v);
    else if (renaming?.kind === 'scene') store.renameScene(renaming.i, v);
    renaming = null;
  }
</script>

{#snippet renamer(value: string)}
  <!-- svelte-ignore a11y_autofocus -->
  <input class="ren" {value} autofocus aria-label="Rename" onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') commit(e); else if (e.key === 'Escape') renaming = null; }} onblur={commit} />
{/snippet}

<div class="gv">
  <div class="grid">
    {#each store.project.tracks as t, i (t.id)}
      {#if renaming?.kind === 'track' && renaming.i === i}
        {@render renamer(t.name)}
      {:else}
        <button class="head" class:sel={store.track === i} style:--c={t.color} title="Double-click to rename"
          onclick={() => select(i, store.scene)} ondblclick={() => (renaming = { kind: 'track', i })}>
          <span class="tn">{t.name}</span><span class="kind">{kindOf(i)}{t.editorLocked ? ' ⊠' : ''}</span>
        </button>
      {/if}
    {/each}
    <div class="label center">SCENES</div>

    {#each store.project.scenes as scene, r (r)}
      {#each store.project.tracks as t, i (t.id)}
        {@const clip = t.slots[r]}
        {@const tv = store.tracks[i]}
        {@const playing = tv?.slot === r && store.playing}
        {@const queued = tv?.queued === r}
        <button class="cell" class:filled={!!clip} class:playing class:queued class:cursor={store.track === i && store.scene === r}
          style:--c={t.color}
          aria-label={clip ? `${t.name} ${clip.name}${playing ? ' playing' : ''}` : `${t.name} empty slot ${r + 1}`}
          onclick={(e) => cellClick(i, r, e)}>
          {#if clip}
            <span class="tri"></span>
            <span class="cn">{clip.name}</span>
            <span class="bars">{Math.round(clip.lengthTicks / TICKS_PER_BAR)}</span>
            {#if playing}<span class="prog" style:transform={`scaleX(${tv?.progress ?? 0})`}></span>{/if}
          {/if}
        </button>
      {/each}
      {#if renaming?.kind === 'scene' && renaming.i === r}
        {@render renamer(scene.name)}
      {:else}
        <button class="scene" class:cursor={store.scene === r} title="Launch scene · double-click to rename"
          onclick={() => { store.scene = r; store.launchScene(r); }} ondblclick={() => (renaming = { kind: 'scene', i: r })}>
          <span class="stri"></span>{scene.name}
        </button>
      {/if}
    {/each}
    {#each store.project.tracks as t, i (t.id)}
      <button class="stop" aria-label={`Stop ${t.name}`} title={`Stop ${t.name}`} onclick={() => store.stopTrack(i)}><span></span></button>
    {/each}
    <button class="stopall" onclick={() => store.stopAll()}>■ STOP ALL</button>
  </div>

  <div class="mixrow">
    {#each store.project.tracks as t, i (t.id)}
      <div class="strip">
        <Meter level={store.meters.peaks[i] ?? 0} color={t.color} />
        <div class="sctl">
          <div class="vp">
            <button class="vol" title="Drag or scroll · double-click -6 dB"
              onwheel={(e) => { e.preventDefault(); store.editTrack(i, (x) => ({ ...x, volume: Math.min(6, Math.max(-70, (x.volume <= -70 ? -60 : x.volume) + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.1 : 1))) }), { coalesce: `vol:${i}` }); }}
              ondblclick={() => store.editTrack(i, (x) => ({ ...x, volume: -6 }))}>{fmtVol(t.volume)}</button>
            <button class="pan" title="Scroll to pan · double-click centres"
              onwheel={(e) => { e.preventDefault(); store.editTrack(i, (x) => ({ ...x, pan: Math.min(1, Math.max(-1, x.pan + (e.deltaY < 0 ? 0.04 : -0.04))) }), { coalesce: `pan:${i}` }); }}
              ondblclick={() => store.editTrack(i, (x) => ({ ...x, pan: 0 }))}>{fmtPan(t.pan)}</button>
          </div>
          <span class="ms">
            <button class:mute={t.mute} aria-label={`Mute ${t.name}`} aria-pressed={t.mute} onclick={() => store.editTrack(i, (x) => ({ ...x, mute: !x.mute }))}>M</button>
            <button class:solo={t.solo} aria-label={`Solo ${t.name}`} aria-pressed={t.solo} onclick={() => store.editTrack(i, (x) => ({ ...x, solo: !x.solo }))}>S</button>
          </span>
        </div>
      </div>
    {/each}
    <div class="strip master">
      <Meter level={store.meters.master[0]} color="#FF6B1A" />
      <Meter level={store.meters.master[1]} color="#FF6B1A" />
      <div class="sctl"><span class="label">MASTER</span>
        <button class="vol" title="Scroll · double-click 0 dB" onwheel={(e) => { e.preventDefault(); store.setMaster((store.project.masterVolume ?? 0) + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.1 : 1)); }}
          ondblclick={() => store.setMaster(0)}>{fmtVol(store.project.masterVolume ?? 0)}</button>
      </div>
    </div>
  </div>
</div>

<style>
  .gv { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: auto; font-family: var(--mono); }
  .grid { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)) 92px; grid-auto-rows: 24px; gap: 2px; padding: 4px; }
  .head { display: flex; align-items: center; gap: 6px; padding: 0 7px; border: 0; border-radius: 2px; background: var(--card); min-width: 0; }
  .head.sel { background: var(--c); color: var(--ground); }
  .tn { font-family: var(--sans); font-weight: 700; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kind { margin-left: auto; font-size: 9px; opacity: 0.75; }
  .center { display: flex; align-items: center; justify-content: center; }
  .cell { position: relative; overflow: hidden; border: 0; border-radius: 2px; background: #101013; display: flex; align-items: center; gap: 5px; padding: 0 6px; min-width: 0; text-align: left; }
  .cell.filled { background: #1A1A20; box-shadow: inset 2px 0 0 var(--c); }
  .cell.playing { background: var(--c); color: var(--ground); box-shadow: none; }
  .cell.queued { box-shadow: inset 0 0 0 1px var(--c); animation: blink 0.5s steps(2) infinite; }
  .cell.cursor { box-shadow: inset 0 0 0 2px var(--text); }
  @keyframes blink { 50% { box-shadow: none; } }
  .tri { width: 0; height: 0; border-left: 6px solid var(--c); border-top: 4px solid transparent; border-bottom: 4px solid transparent; flex-shrink: 0; }
  .playing .tri { border-left-color: var(--ground); }
  .cn { font-weight: 700; font-size: 10.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bars { margin-left: auto; font-size: 9px; opacity: 0.6; }
  .prog { position: absolute; left: 0; bottom: 0; width: 100%; height: 2px; background: var(--ground); opacity: 0.4; transform-origin: 0 0; }
  .scene { display: flex; align-items: center; gap: 6px; padding: 0 6px; border: 0; border-radius: 2px; background: var(--card); font: 700 10.5px var(--mono); min-width: 0; overflow: hidden; white-space: nowrap; }
  .scene.cursor { box-shadow: inset 0 0 0 1px var(--text); }
  .stri { width: 0; height: 0; border-left: 6px solid var(--text); border-top: 4px solid transparent; border-bottom: 4px solid transparent; flex-shrink: 0; }
  .stop { border: 0; border-radius: 2px; background: var(--cell); display: flex; align-items: center; justify-content: center; }
  .stop span { width: 7px; height: 7px; background: #5A5A66; }
  .stop:hover span { background: var(--text); }
  .stopall { border: 0; border-radius: 2px; background: #1C1C22; font: 800 9px var(--mono); letter-spacing: 0.1em; }
  .ren { min-width: 0; border: 1px solid var(--orange); border-radius: 2px; background: var(--ground); color: var(--text); font: 700 11px var(--mono); padding: 0 5px; }
  .mixrow { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)) 92px; gap: 2px; padding: 4px; margin-top: auto; border-top: 1px solid var(--line); flex-shrink: 0; }
  .strip { display: flex; gap: 5px; height: 42px; min-width: 0; }
  .strip :global(.meter) { width: 5px; border-radius: 1px; }
  .master { padding-left: 5px; border-left: 1px solid var(--line); gap: 3px; }
  .sctl { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: space-between; font-size: 10px; }
  .vp { display: flex; justify-content: space-between; gap: 4px; }
  .vol { font: 800 11px var(--mono); background: none; border: 0; padding: 0; text-align: left; cursor: ns-resize; }
  .pan { color: var(--muted); background: none; border: 0; padding: 0; font: 10px var(--mono); cursor: ew-resize; }
  .ms { display: flex; gap: 2px; }
  .ms button { flex: 1; height: 16px; border: 0; border-radius: 2px; background: var(--line2); font: 800 9px var(--mono); }
  .ms button.mute { background: var(--yellow); color: var(--ground); }
  .ms button.solo { background: var(--blue); color: var(--ground); }
</style>
