<script lang="ts">
  import { emptyTrackHint } from '../track-projection.ts';
  import { MAX_TRACKS, SCENES, meterBar, meterMap, TICKS_PER_BAR, type Clip, type FollowAction, type SceneFollow } from '@wubl/engine';
  import { followBadge } from '../arrange.ts';
  import type { Store } from '../state.svelte.ts';
  import Meter from './Meter.svelte';
  import { liveControl } from './live-control.ts';
  import { dragGesture, dragJustEnded, dropEl, openMenu, SEP, type MenuEntry } from './gesture.ts';
  import { trackMenu, trackTarget } from './menus.ts';
  import { carriesFiles, dropFiles, importFiles, pickSample } from './audio-ui.ts';

  let { store }: { store: Store } = $props();
  // Progress changes every display frame. The grid only needs to know
  // which slots gained or lost a playing or queued highlight.
  const playingSlot = $state<(number | null)[]>([]);
  const queuedSlot = $state<(number | null)[]>([]);
  $effect.pre(() => {
    const tracks = store.tracks;
    playingSlot.length = queuedSlot.length = tracks.length;
    for (let i = 0; i < tracks.length; i++) {
      playingSlot[i] = tracks[i]?.slot ?? null;
      queuedSlot[i] = tracks[i]?.queued ?? null;
    }
  });
  /** Tracks the agent's pending proposals touch (COLLABORATE mode). */
  const proposed = $derived(store.proposedTracks);
  /** The cell a desktop file is dragged over ("track:slot"). */
  let fileOver = $state<string | null>(null);
  function fileDrop(e: DragEvent, track: number, slot: number) {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    fileOver = null;
    select(track, slot);
    void dropFiles(store, e.dataTransfer?.files, (files) => importFiles(store, files, { track, slot }));
  }
  const mss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  let renaming = $state<{ kind: 'track' | 'scene' | 'clip'; i: number; r?: number } | null>(null);

  const fmtVol = (v: number) => (v <= -70 ? '-inf' : v.toFixed(1));
  const fmtPan = (p: number) => (Math.abs(p) < 0.01 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 50)}`);
  /** The group a track's strip goes into, if any. */
  const groupOf = (i: number) => { const o = store.project.tracks[i]?.output; return o ? store.project.tracks.find((x) => x.id === o && x.group) : undefined; };
  const kindOf = (i: number) => {
    const e = store.project.tracks[i]?.editor;
    return e === 'tracker' ? 'TRK' : e === 'steps' ? 'STP' : e === 'roll' ? 'ROLL' : '';
  };

  function select(track: number, scene: number) {
    store.select({ track, scene });
  }

  function cellClick(track: number, slot: number, e: MouseEvent) {
    if (dragJustEnded()) return;
    select(track, slot);
    const has = !!store.project.tracks[track]?.slots[slot];
    if (e.detail >= 2) {
      if (!has) store.createClip(track, slot);
      store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true } }));
      store.focus = 'bottom';
      return;
    }
    // ● on and the track armed (or a take running on it): launching an empty cell records / ends the take.
    if (!store.liveRender && (has || takes(track))) store.launch(track, slot);
  }
  const takes = (track: number) => store.take?.track === track || (store.rec && store.armed === track);

  const sceneName = (r: number) => store.project.scenes[r]?.name ?? `${r + 1}`;

  const clipBars = (clip: Clip) => Math.round(clip.lengthTicks / (clip.meter ? meterBar(clip.meter) : TICKS_PER_BAR) * 100) / 100;

  function cellMenu(e: MouseEvent, i: number, r: number) {
    select(i, r);
    const t = store.project.tracks[i]!;
    const clip = t.slots[r];
    if (!clip) {
      openMenu(store, e, `empty · ${t.name} · ${sceneName(r)}`, [
        { label: 'New clip', hint: 'ENTER', run: () => store.createClip(i, r) },
        { label: 'Paste', hint: '⌘V', run: store.clipboard ? () => store.pasteClip() : undefined },
        SEP,
        { label: 'Import sample here…', hint: '⌘I', run: () => pickSample({ track: i, slot: r }) },
        { label: 'Record a take here…', live: true, run: store.take ? undefined : () => store.openRecord({ track: i, slot: r }) },
        { label: store.armed === i ? 'Disarm recording' : 'Arm for recording', hint: '⇧R', live: true, on: store.armed === i, run: () => store.toggleArm(i) },
        { label: 'Bounce scene row to audio…', hint: '⌘B', live: true, run: () => store.openBounce(i, r, 'scene') },
      ]);
      return;
    }
    const bars = clipBars(clip);
    openMenu(store, e, `clip · ${clip.name} · ${t.name}`, [
      { label: store.tracks[i]?.slot === r && store.playing ? 'Stop' : 'Launch', hint: 'ENTER', live: true, run: () => store.launch(i, r) },
      { label: 'Edit', hint: 'dbl-click', run: () => store.openEditor() },
      { label: 'Rename', run: () => (renaming = { kind: 'clip', i, r }) },
      SEP,
      { label: 'Duplicate', hint: '⌘D · ⌥-drag', run: () => store.duplicateClip(i, r) },
      { label: 'Copy', hint: '⌘C', run: () => store.copyClip() },
      { label: 'Cut', hint: '⌘X', run: () => store.cutClip() },
      { label: 'Paste over it', hint: '⌘V', run: store.clipboard ? () => store.pasteClip() : undefined },
      SEP,
      { label: 'Length', row: [1, 2, 4, 8, 16, 32, 64].map((b) => ({ label: `${b}`, title: `${b} bar${b > 1 ? 's' : ''}`, on: bars === b, run: () => store.setClipBarsAt(i, r, b) })) },
      { label: 'Place on timeline at the cue', run: () => store.placeClip(i, r, store.cue) },
      SEP,
      { label: 'Bounce to audio…', hint: '⌘B', live: true, run: () => store.openBounce(i, r, 'clip') },
      { label: store.armed === i ? 'Disarm recording' : 'Arm for recording', hint: '⇧R', live: true, on: store.armed === i, run: () => store.toggleArm(i) },
      SEP,
      { label: 'Delete', hint: 'BKSP', danger: true, run: () => store.setClip(i, r, null) },
    ]);
  }

  /** FOLLOW: after N bars, then launch another scene (or stop). A row choice closes the menu, so each has a default. */
  function followItems(r: number): MenuEntry[] {
    const f = store.project.scenes[r]?.follow;
    const set = (x: Partial<SceneFollow>) => store.setSceneFollow(r, { bars: f?.bars ?? 4, action: f?.action ?? 'next', ...(f?.chance !== undefined ? { chance: f.chance } : {}), ...x });
    const then = (a: FollowAction | null) => ({ label: a ? a.toUpperCase() : 'OFF', title: a ? `then ${a}` : 'no follow action', on: a ? f?.action === a : !f, run: () => (a ? set({ action: a }) : store.setSceneFollow(r, null)) });
    return [
      { label: `Follow${f ? ` · ${followBadge(f)}${f.chance !== undefined ? ` ${Math.round(f.chance * 100)}%` : ''}` : ' · off'}`, disabled: true },
      { label: 'After', row: [1, 2, 4, 8, 16].map((n) => ({ label: `${n}`, title: `after ${n} bar${n === 1 ? '' : 's'}`, on: f?.bars === n, run: () => set({ bars: n }) })) },
      { label: 'Then', row: (['next', 'prev', 'first'] as const).map(then) },
      { label: 'or', row: [...(['any', 'again', 'stop'] as const).map(then), then(null)] },
      { label: 'Chance', row: [0.5, 0.75, 1].map((c) => ({ label: `${c * 100}%`, title: `${c * 100}% chance`, on: !!f && (f.chance ?? 1) === c, run: () => set({ chance: c }) })) },
    ];
  }

  function sceneMenu(e: MouseEvent, r: number) {
    select(store.track, r);
    const empty = store.project.tracks.every((t) => !t.slots[r]);
    openMenu(store, e, `scene · ${sceneName(r)}`, [
      { label: 'Launch', hint: '⇧ENTER', live: true, run: empty ? undefined : () => store.launchScene(r) },
      { label: 'Rename', hint: 'dbl-click', run: () => (renaming = { kind: 'scene', i: r }) },
      SEP,
      { label: 'Duplicate scene', hint: '⌥-drag', run: empty ? undefined : () => store.duplicateScene(r) },
      { label: 'Insert empty scene below', run: () => store.insertScene(r) },
      { label: 'Place on timeline at the cue', run: empty ? undefined : () => { if (store.placeScene(r, store.cue)) store.flash(`placed ${sceneName(r)}`); } },
      SEP,
      ...followItems(r),
      SEP,
      { label: 'Delete scene', danger: true, run: () => store.deleteScene(r) },
    ]);
  }

  function clipDrag(e: PointerEvent, i: number, r: number) {
    const t = store.project.tracks[i]!;
    const clip = t.slots[r];
    if (!clip) return;
    dragGesture(store, e, {
      ghost: { label: `▶ ${clip.name}`, color: t.color },
      resolve: (el, x) => {
        // Hover the TIMELINE tab to open it, then drop on the clip's own lane to place it there.
        const tab = dropEl(el, 'view-tab');
        if (tab?.dataset.viewTab === 'timeline') {
          if (store.layout.centre.view !== 'timeline') store.setLayout((l) => ({ ...l, centre: { view: 'timeline' } }));
          return { rect: tab.getBoundingClientRect(), label: 'TIMELINE', verb: () => 'OPEN', copyable: false, apply: () => {} };
        }
        const lane = dropEl(el, 'lane');
        if (lane) {
          if (Number(lane.dataset.lane) !== i) return null;
          const area = lane.closest('[data-total]') as HTMLElement | null;
          const total = Number(area?.dataset.total ?? 0);
          if (!total) return null;
          const lr = lane.getBoundingClientRect();
          const meter = meterMap(store.project.arrangement?.meter);
          const at = meter.floor((x - lr.left) / lr.width * total);
          const w = (clip.lengthTicks / total) * lr.width;
          return {
            rect: new DOMRect(lr.left + (at / total) * lr.width, lr.top + 3, w, lr.height - 6),
            label: `${t.name} · bar ${meter.bar(at)}`, verb: () => 'PLACE', copyable: false,
            apply: () => { store.placeClip(i, r, at); },
          };
        }
        const c = dropEl(el, 'drop-cell');
        if (!c) return null;
        const [ti, ri] = c.dataset.dropCell!.split(':').map(Number) as [number, number];
        if (ti === i && ri === r) return null;
        const there = store.project.tracks[ti]!.slots[ri];
        return {
          rect: c.getBoundingClientRect(),
          label: `${store.project.tracks[ti]!.name} · ${sceneName(ri)}`,
          verb: (copy) => (copy ? (there ? '⌥ COPY OVER' : '⌥ COPY') : there ? 'SWAP' : 'MOVE'),
          apply: (copy) => store.dropClip({ track: i, slot: r }, { track: ti, slot: ri }, copy),
        };
      },
    });
  }

  function trackDrag(e: PointerEvent, i: number) {
    const t = store.project.tracks[i]!;
    dragGesture(store, e, { ghost: { label: t.name, color: t.color }, resolve: (el) => trackTarget(store, el, i) });
  }

  function sceneDrag(e: PointerEvent, r: number) {
    dragGesture(store, e, {
      ghost: { label: `▶ ${sceneName(r)}`, color: 'var(--line2)', dark: true },
      resolve: (el) => {
        const c = dropEl(el, 'drop-scene');
        if (!c) return null;
        const at = Number(c.dataset.dropScene);
        if (at === r) return null;
        return { rect: c.getBoundingClientRect(), label: `row ${at + 1} (${sceneName(at)})`, apply: (copy) => store.dropScene(r, at, copy) };
      },
    });
  }

  $effect(() => {
    store.keyHandlers.centre = (e) => {
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'ArrowRight') { select((store.track + (k === 'ArrowRight' ? 1 : -1) + store.project.tracks.length) % store.project.tracks.length, store.scene); return true; }
      if (k === 'ArrowUp' || k === 'ArrowDown') { select(store.track, (store.scene + (k === 'ArrowDown' ? 1 : -1) + SCENES) % SCENES); return true; }
      if (k === 'Enter') {
        if (e.shiftKey) store.launchScene(store.scene);
        else if (!store.selectedClip && !takes(store.track)) store.createClip();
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
    else if (renaming?.kind === 'clip') { select(renaming.i, renaming.r!); store.renameClip(v); }
    renaming = null;
  }
</script>

{#snippet renamer(value: string)}
  <!-- svelte-ignore a11y_autofocus -->
  <input class="ren" {value} autofocus aria-label="Rename" onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') commit(e); else if (e.key === 'Escape') renaming = null; }} onblur={commit} />
{/snippet}

<div class="gv" style:--n={store.project.tracks.length}>
  <div class="grid">
    {#each store.project.tracks as t, i (t.id)}
      {#if renaming?.kind === 'track' && renaming.i === i}
        {@render renamer(t.name)}
      {:else}
        {@const grp = groupOf(i)}
        <button class="head" class:sel={store.track === i} class:proposed={proposed.has(t.id)} data-proposed={proposed.has(t.id) ? '' : undefined} class:group={t.group} class:member={!!grp} class:frozen={!!t.frozen} style:--c={t.color} style:--g={grp?.color} title="Double-click to rename · drag to move · ⌥-drag to copy · right-click for more"
          data-drop-track={i} data-menu onpointerdown={(e) => trackDrag(e, i)}
          oncontextmenu={(e) => { select(i, store.scene); openMenu(store, e, `track · ${t.name}`, trackMenu(store, i, () => (renaming = { kind: 'track', i }))); }}
          onclick={() => { if (!dragJustEnded()) select(i, store.scene); }} ondblclick={() => (renaming = { kind: 'track', i })}>
          {#if t.group}<span class="fold" title="Group: its tracks' strips mix into it">▸▤</span>{/if}<span class="tn">{t.name}</span>{#if store.freezing === t.id}<span class="frz" data-freezing={i}>FREEZING {Math.round((store.exportProgress ?? 0) * 100)}%<button class="frz-x" data-freeze-cancel title="Stop freezing: the track stays as it was" aria-label="Stop freezing" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); store.cancelRender(); }}>✕</button></span>{:else if t.frozen}<span class="frz" data-frozen={i} title="Frozen: plays its rendered audio; unfreeze to change it">❄ FROZEN</span>{/if}{#if store.armed === i}<span class="arm" data-armed={i} title="Armed: with ● on, launching an empty cell records a take">● ARM</span>{/if}<span class="kind">{kindOf(i)}{t.editorLocked ? ' ⊠' : ''}</span>
        </button>
      {/if}
    {/each}
    {#if store.project.tracks.length < MAX_TRACKS}
      <div class="adds"><button class="add" title={emptyTrackHint(store)} onclick={() => store.addTrack()}>+ TRACK</button><button class="add" title="Add a group: tracks routed into it mix together" onclick={() => store.addTrack({ group: true })}>+ GROUP</button></div>
    {:else}<div class="label center">SCENES</div>{/if}

    {#each store.project.scenes as scene, r (r)}
      {#each store.project.tracks as t, i (t.id)}
        {@const clip = t.slots[r]}
        {@const playing = !store.liveRender && playingSlot[i] === r && store.playing}
        {@const queued = !store.liveRender && queuedSlot[i] === r}
        {#if t.group}
          <div class="cell none" aria-hidden="true"></div>
        {:else if renaming?.kind === 'clip' && renaming.i === i && renaming.r === r && clip}
          {@render renamer(clip.name)}
        {:else}
        {@const taking = store.take?.track === i && store.take.slot === r}
        <button class="cell" class:filled={!!clip} class:playing class:queued class:taking class:filedrop={fileOver === `${i}:${r}`} class:cursor={store.track === i && store.scene === r}
          style:--c={t.color} data-live-editable {...liveControl(store, undefined, !!clip || takes(i))}
          aria-label={clip ? `${t.name} ${clip.name}${playing ? ' playing' : ''}` : `${t.name} empty slot ${r + 1}`}
          data-drop-cell="{i}:{r}" data-audio-clip={clip?.audio ? '' : undefined} data-take-cell={taking ? store.take?.phase : undefined}
          ondragover={(e) => { if (carriesFiles(e)) { e.preventDefault(); e.stopPropagation(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; fileOver = `${i}:${r}`; } }}
          ondragleave={() => { if (fileOver === `${i}:${r}`) fileOver = null; }} ondrop={(e) => fileDrop(e, i, r)}
          data-menu onpointerdown={(e) => clipDrag(e, i, r)} oncontextmenu={(e) => cellMenu(e, i, r)}
          onclick={(e) => cellClick(i, r, e)}>
          {#if clip}
            <span class="tri"></span>
            <span class="cn">{clip.name}</span>{#if clip.audio}<span class="wv" title={clip.audio.slices ? `audio · ${clip.audio.slices.length} slices` : 'audio'}>∿</span>{/if}
            <span class="bars">{clipBars(clip)}</span>
            {#if playing}<span class="prog" style:transform={`scaleX(${store.tracks[i]?.progress ?? 0})`}></span>{/if}
          {/if}
          {#if taking && store.take}<span class="tk">● {store.take.phase === 'waiting' ? 'WAIT' : 'REC'} {mss(store.take.seconds)}</span>{/if}
          {#if fileOver === `${i}:${r}`}<span class="droptip">DROP → {t.name} · slot {r + 1}</span>{/if}
        </button>
        {/if}
      {/each}
      {#if renaming?.kind === 'scene' && renaming.i === r}
        {@render renamer(scene.name)}
      {:else}
        <button class="scene" class:cursor={store.scene === r} data-live-editable {...liveControl(store, 'Launch scene · double-click to rename · drag to move · ⌥-drag to copy')}
          data-drop-scene={r} data-menu onpointerdown={(e) => sceneDrag(e, r)} oncontextmenu={(e) => sceneMenu(e, r)}
          onclick={() => { if (dragJustEnded()) return; select(store.track, r); if (!store.liveRender) store.launchScene(r); }} ondblclick={() => (renaming = { kind: 'scene', i: r })}>
          <span class="stri"></span><span class="sn">{scene.name}</span>
          {#if scene.follow}<span class="fb" data-follow-badge={r} title={`follow: after ${scene.follow.bars} bar${scene.follow.bars === 1 ? '' : 's'}, ${scene.follow.action}${scene.follow.chance !== undefined ? ` (${Math.round(scene.follow.chance * 100)}%)` : ''}`}>{followBadge(scene.follow)}</span>{/if}
        </button>
      {/if}
    {/each}
    {#each store.project.tracks as t, i (t.id)}
      <button class="stop" aria-label={`Stop ${t.name}`} {...liveControl(store, `Stop ${t.name}`)} onclick={() => store.stopTrack(i)}><span></span></button>
    {/each}
    <button class="stopall" {...liveControl(store)} onclick={() => store.stopAll()}>■ STOP ALL</button>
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
  .grid { display: grid; grid-template-columns: repeat(var(--n), minmax(104px, 1fr)) 92px; grid-auto-rows: 24px; gap: 2px; padding: 4px; }
  .head { display: flex; align-items: center; gap: 6px; padding: 0 7px; border: 0; border-radius: 2px; background: var(--card); min-width: 0; }
  .head.sel { background: var(--c); color: var(--ground); }
  .head.proposed { outline: 1px dashed var(--orange); outline-offset: -1px; }
  .head.proposed::after { content: '◆'; color: var(--orange); font-size: 8px; margin-left: auto; }
  .head.group { background: color-mix(in srgb, var(--c) 18%, var(--card)); box-shadow: inset 0 2px 0 var(--c); }
  .head.group.sel { background: var(--c); }
  .head.member { box-shadow: inset 3px 0 0 var(--g); padding-left: 10px; }
  .head.frozen { background-image: repeating-linear-gradient(135deg, transparent 0 6px, rgba(120, 200, 255, 0.10) 6px 8px); }
  .fold { flex-shrink: 0; font: 800 10px var(--mono); }
  .frz-x { margin-left: 3px; padding: 0 2px; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
  .frz-x:hover { color: var(--text, #fff); }
  .frz { flex-shrink: 0; padding: 0 3px; border-radius: 2px; background: var(--ground); color: var(--cyan, #3DD6F5); font: 800 9px/13px var(--mono); }
  .adds { display: flex; gap: 2px; min-width: 0; }
  .add { flex: 1; min-width: 0; border: 1px dashed var(--line2); border-radius: 2px; background: none; color: var(--muted); font: 800 8.5px var(--mono); letter-spacing: 0.06em; padding: 0; white-space: nowrap; overflow: hidden; }
  .add:hover { color: var(--text); border-color: var(--text); }
  .cell.none { background: repeating-linear-gradient(135deg, transparent 0 5px, #121216 5px 6px); pointer-events: none; }
  .tn { font-family: var(--sans); font-weight: 700; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kind { margin-left: auto; font-size: 9px; opacity: 0.75; }
  .center { display: flex; align-items: center; justify-content: center; }
  .cell { position: relative; overflow: hidden; border: 0; border-radius: 2px; background: #101013; display: flex; align-items: center; gap: 5px; padding: 0 6px; min-width: 0; text-align: left; }
  .cell.filled { background: #1A1A20; box-shadow: inset 2px 0 0 var(--c); }
  .cell.playing { background: var(--c); color: var(--ground); box-shadow: none; }
  .cell.queued { box-shadow: inset 0 0 0 1px var(--c); animation: blink 0.5s steps(2) infinite; }
  .cell.cursor { box-shadow: inset 0 0 0 2px var(--text); }
  .cell.taking { background: var(--pink); color: var(--ground); box-shadow: none; }
  .cell.filedrop { outline: 2px dashed var(--orange); outline-offset: -2px; background: color-mix(in srgb, var(--orange) 14%, #101013); }
  .tk { margin-left: auto; font: 800 9.5px var(--mono); white-space: nowrap; }
  .droptip { font: 700 9px var(--mono); color: var(--orange); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .wv { font-size: 11px; opacity: 0.7; }
  .arm { flex-shrink: 0; padding: 0 3px; border-radius: 2px; background: var(--ground); color: var(--pink); font: 800 9px/13px var(--mono); }
  @keyframes blink { 50% { box-shadow: none; } }
  .tri { width: 0; height: 0; border-left: 6px solid var(--c); border-top: 4px solid transparent; border-bottom: 4px solid transparent; flex-shrink: 0; }
  .playing .tri { border-left-color: var(--ground); }
  .cn { font-weight: 700; font-size: 10.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bars { margin-left: auto; font-size: 9px; opacity: 0.6; }
  .prog { position: absolute; left: 0; bottom: 0; width: 100%; height: 2px; background: var(--ground); opacity: 0.4; transform-origin: 0 0; }
  .scene { display: flex; align-items: center; gap: 6px; padding: 0 6px; border: 0; border-radius: 2px; background: var(--card); font: 700 10.5px var(--mono); min-width: 0; overflow: hidden; white-space: nowrap; }
  .sn { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .fb { flex-shrink: 0; margin-left: auto; padding: 0 3px; border: 1px solid var(--yellow); border-radius: 2px; color: var(--yellow); font: 800 9px/12px var(--mono); }
  .scene.cursor { box-shadow: inset 0 0 0 1px var(--text); }
  .stri { width: 0; height: 0; border-left: 6px solid var(--text); border-top: 4px solid transparent; border-bottom: 4px solid transparent; flex-shrink: 0; }
  /* The launch action is unavailable. The names and selection stay legible for editing. */
  .cell[data-live-blocked] .tri, .scene[data-live-blocked] .stri { border-left-color: var(--muted); opacity: 0.4; cursor: not-allowed; }
  .stop { border: 0; border-radius: 2px; background: var(--cell); display: flex; align-items: center; justify-content: center; }
  .stop span { width: 7px; height: 7px; background: #5A5A66; }
  .stop:hover span { background: var(--text); }
  .stopall { border: 0; border-radius: 2px; background: #1C1C22; font: 800 9px var(--mono); letter-spacing: 0.1em; }
  .ren { min-width: 0; border: 1px solid var(--orange); border-radius: 2px; background: var(--ground); color: var(--text); font: 700 11px var(--mono); padding: 0 5px; }
  .mixrow { display: grid; grid-template-columns: repeat(var(--n), minmax(104px, 1fr)) 92px; gap: 2px; padding: 4px; margin-top: auto; border-top: 1px solid var(--line); flex-shrink: 0; }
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
