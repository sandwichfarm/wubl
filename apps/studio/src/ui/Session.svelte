<script lang="ts">
  import { TICKS_PER_BAR } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';
  import { BUNDLED_DEVICES } from '../generated/devices.ts';
  import Chain from './Chain.svelte';
  import Meter from './Meter.svelte';

  let { store }: { store: Store } = $props();
  let address = $state('');
  const glyph = (id: string) => id.replace('fx-', '').slice(0, 2).toUpperCase();
  const fmtVol = (v: number) => (v <= -70 ? '-inf' : v.toFixed(1));
  const fmtPan = (p: number) => (Math.abs(p) < 0.01 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 50)}`);

  function cellClick(track: number, slot: number, e: MouseEvent) {
    store.track = track;
    store.scene = slot;
    const has = !!store.project.tracks[track]?.slots[slot];
    if (e.detail >= 2) {
      if (!has) store.createClip(track, slot);
      store.view = 'clip';
      return;
    }
    if (has) store.launch(track, slot);
  }
</script>

<div class="session">
  <div class="main">
    <div class="grid">
      {#each store.project.tracks as t, i (t.id)}
        <button class="head" class:sel={store.track === i} style:--c={t.color} onclick={() => { store.track = i; store.deviceSlot = 0; store.page = 0; }}>
          <span class="chip"></span>
          <span class="tname">{t.name}</span>
          <span class="kind mono">{t.instrument ? glyph(t.instrument.kind) : ''}</span>
        </button>
      {/each}
      <div class="label center">SCENES</div>

      {#each store.project.scenes as scene, r (r)}
        {#each store.project.tracks as t, i (t.id)}
          {@const clip = t.slots[r]}
          {@const tv = store.tracks[i]}
          {@const playing = tv?.slot === r && store.playing}
          {@const queued = tv?.queued === r || (tv?.queued === null && tv?.slot === r && store.playing)}
          <button
            class="cell" class:filled={!!clip} class:playing class:queued class:cursor={store.track === i && store.scene === r}
            style:--c={t.color}
            aria-label={clip ? `${t.name} ${clip.name}${playing ? ' playing' : ''}` : `${t.name} empty slot ${r + 1}`}
            onclick={(e) => cellClick(i, r, e)}
          >
            {#if clip}
              {#if playing}<svg width="9" height="10" viewBox="0 0 9 10" aria-hidden="true"><path d="M1 1 L8 5 L1 9 Z" fill="#0A0A0C" /></svg>{/if}
              <span class="cname">{clip.name}</span>
              <span class="bars mono">{Math.round(clip.lengthTicks / TICKS_PER_BAR)} BAR</span>
              {#if playing}<span class="prog" style:width={`${(tv?.progress ?? 0) * 100}%`}></span>{/if}
            {:else}
              <span class="stop"></span>
            {/if}
          </button>
        {/each}
        <button class="scene" class:cursor={store.scene === r} onclick={() => { store.scene = r; store.launchScene(r); }}>
          <svg width="9" height="10" viewBox="0 0 9 10" aria-hidden="true"><path d="M1 1 L8 5 L1 9 Z" fill="currentColor" /></svg>
          <span class="mono">{scene.name}</span>
        </button>
      {/each}
    </div>

    <div class="mixrow">
      {#each store.project.tracks as t, i (t.id)}
        <div class="strip">
          <Meter level={store.meters.peaks[i] ?? 0} color={t.color} />
          <div class="sctl mono">
            <button class="vol" title="Scroll to change volume · double-click for -6 dB"
              onwheel={(e) => { e.preventDefault(); store.editTrack(i, (x) => ({ ...x, volume: Math.min(6, Math.max(-70, (x.volume <= -70 ? -60 : x.volume) + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.1 : 1))) })); }}
              ondblclick={() => store.editTrack(i, (x) => ({ ...x, volume: -6 }))}>{fmtVol(t.volume)}</button>
            <button class="pan" title="Scroll to pan · double-click to centre"
              onwheel={(e) => { e.preventDefault(); store.editTrack(i, (x) => ({ ...x, pan: Math.min(1, Math.max(-1, x.pan + (e.deltaY < 0 ? 0.04 : -0.04))) })); }}
              ondblclick={() => store.editTrack(i, (x) => ({ ...x, pan: 0 }))}>PAN {fmtPan(t.pan)}</button>
            <span class="ms">
              <button class:mute={t.mute} aria-label="Mute" aria-pressed={t.mute} onclick={() => store.editTrack(i, (x) => ({ ...x, mute: !x.mute }))}>M</button>
              <button class:solo={t.solo} aria-label="Solo" aria-pressed={t.solo} onclick={() => store.editTrack(i, (x) => ({ ...x, solo: !x.solo }))}>S</button>
            </span>
          </div>
        </div>
      {/each}
      <div class="strip master">
        <Meter level={store.meters.master[0]} color="#FF6B1A" />
        <Meter level={store.meters.master[1]} color="#FF6B1A" />
        <div class="sctl mono"><span class="label">MASTER</span><span class="vol">{(20 * Math.log10(Math.max(1e-6, Math.max(...store.meters.master)))).toFixed(1)}</span></div>
      </div>
    </div>
  </div>

  <aside aria-label="Device browser">
    <div class="label">DEVICES → {store.selectedTrack.name}</div>
    {#each BUNDLED_DEVICES as d (d.id)}
      <button class="dev" onclick={() => store.addDevice(d.id)} title={`Add ${d.title} to track ${store.selectedTrack.name}`}>
        <span class="glyph mono" style:background={d.role === 'instrument' ? (d.id === 'drums' ? '#FF6B1A' : '#3D7BFF') : '#1FD18A'}>{glyph(d.id)}</span>
        <span class="dmeta">
          <span class="dname">{d.title}</span>
          <span class="mono dsub">{d.role.toUpperCase()} · {d.hash.slice(0, 8)}</span>
        </span>
      </button>
    {/each}
    <label class="label" for="addr">LOAD BY ADDRESS</label>
    <input id="addr" class="addr mono" placeholder="naddr1… or nevent1…" bind:value={address} onkeydown={(e) => e.stopPropagation()} />
    <div class="addrbtns">
      <button disabled={!address.trim()} onclick={() => { void store.addAddress(address, 'instrument'); address = ''; }}>AS INSTRUMENT</button>
      <button disabled={!address.trim()} onclick={() => { void store.addAddress(address, 'effect'); address = ''; }}>AS EFFECT</button>
    </div>
    <p>Click a device to put it on the selected track. Instruments go first in the chain, effects after (two at most). Each device's controls come from its own declaration.</p>
    <p class="mono hint">DOUBLE-CLICK a slot to edit · ENTER launch · N new clip</p>
  </aside>
</div>

<Chain {store} />

<style>
  .session { flex: 1; min-height: 0; display: flex; }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 12px 12px 0; gap: 8px; overflow: auto; }
  .grid { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)) 112px; gap: 5px; }
  .head { height: 34px; display: flex; align-items: center; gap: 8px; padding: 0 10px; border-radius: 8px; border: 1.5px solid var(--line); background: var(--cell); min-width: 0; }
  .head.sel { border-color: var(--c); background: #1C1C22; }
  .chip { width: 10px; height: 10px; border-radius: 3px; background: var(--c); flex-shrink: 0; }
  .tname { font-weight: 700; font-size: 13px; white-space: nowrap; overflow: hidden; }
  .kind { margin-left: auto; font-size: 10px; color: var(--muted); }
  .center { display: flex; align-items: center; justify-content: center; }
  .cell { position: relative; overflow: hidden; height: 38px; border-radius: 8px; border: 1px solid #1C1C22; background: #101013; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 0 9px; min-width: 0; text-align: left; }
  .cell.filled { justify-content: flex-start; background: #1A1A20; border: 1.5px solid color-mix(in srgb, var(--c) 45%, transparent); }
  .cell.playing { background: var(--c); color: var(--ground); border-color: var(--c); }
  .cell.queued { border: 2px dashed var(--c); animation: blink 0.5s steps(2) infinite; }
  .cell.cursor { outline: 2px solid var(--text); outline-offset: -2px; }
  @keyframes blink { 50% { border-color: transparent; } }
  .cname { font-weight: 700; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bars { margin-left: auto; font-size: 10px; opacity: 0.75; }
  .prog { position: absolute; left: 0; bottom: 0; height: 4px; background: var(--ground); opacity: 0.35; }
  .stop { width: 8px; height: 8px; border-radius: 2px; border: 1.5px solid #3A3A44; }
  .scene { height: 38px; border: 1px solid var(--line2); border-radius: 8px; background: var(--cell); display: flex; align-items: center; gap: 8px; padding: 0 10px; font-size: 11px; font-weight: 600; }
  .scene.cursor { border-color: var(--text); }
  .mixrow { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)) 112px; gap: 5px; padding: 8px 0 10px; border-top: 1px solid #1C1C22; }
  .strip { display: flex; gap: 8px; height: 66px; }
  .strip.master { padding-left: 6px; border-left: 1px solid var(--line); gap: 5px; }
  .sctl { flex: 1; display: flex; flex-direction: column; gap: 4px; font-size: 11px; min-width: 0; }
  .vol { font-weight: 800; font-size: 14px; background: none; border: 0; padding: 0; text-align: left; font-family: var(--mono); cursor: ns-resize; }
  .pan { color: var(--muted); background: none; border: 0; padding: 0; text-align: left; font-family: var(--mono); font-size: 11px; cursor: ew-resize; }
  .ms { display: flex; gap: 4px; }
  .ms button { width: 26px; height: 20px; border: 0; border-radius: 4px; background: var(--line); font-size: 10px; font-weight: 800; font-family: var(--mono); }
  .ms button.mute { background: var(--yellow); color: var(--ground); }
  .ms button.solo { background: var(--blue); color: var(--ground); }
  aside { width: 240px; flex-shrink: 0; border-left: 1px solid var(--line); background: var(--panel); padding: 12px; display: flex; flex-direction: column; gap: 8px; overflow: auto; }
  .dev { display: flex; align-items: center; gap: 10px; padding: 9px; background: var(--card); border-radius: 10px; border: 1px solid var(--line); text-align: left; }
  .dev:hover { border-color: var(--line2); background: #1C1C22; }
  .glyph { width: 30px; height: 30px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 12px; color: var(--ground); flex-shrink: 0; }
  .dmeta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .dname { font-weight: 700; font-size: 14px; }
  .dsub { font-size: 10px; color: var(--muted); }
  p { margin: 4px 0 0; font-size: 12px; line-height: 1.45; color: var(--muted); }
  .hint { font-size: 10px; }
  .addr { background: var(--ground); border: 1px dashed #3A3A44; border-radius: 8px; padding: 9px; color: var(--text); font-size: 12px; }
  .addrbtns { display: flex; gap: 4px; }
  .addrbtns button { flex: 1; border: 1px solid var(--line2); background: #17171C; border-radius: 6px; padding: 6px; font-family: var(--mono); font-size: 10px; font-weight: 800; }
  .addrbtns button:disabled { opacity: 0.4; }
</style>
