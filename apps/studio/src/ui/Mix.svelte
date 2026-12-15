<script lang="ts">
  import type { DeviceRef } from '@wubl/engine';
  import { dragGesture, dragJustEnded, openMenu, primary, SEP } from './gesture.ts';
  import { moduleMenu, moduleTarget, trackMenu, trackTarget } from './menus.ts';
  import { TRACKS } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';

  let { store }: { store: Store } = $props();
  const pos = (v: number) => Math.max(0, Math.min(1, (v + 70) / 76)); // -70..+6 dB
  const fmtVol = (v: number) => (v <= -70 ? '-inf' : v.toFixed(1));
  const fmtPan = (p: number) => (Math.abs(p) < 0.01 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 50)}`);
  const meterPct = (l: number) => (l <= 0 ? 0 : Math.min(100, Math.max(0, ((20 * Math.log10(l) + 60) / 60) * 100)));
  const SCALE = ['+6', '0', '-12', '-24', '-48', '-∞'];

  function drag(e: PointerEvent, set: (db: number) => void) {
    if (!primary(e)) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const at = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const u = 1 - Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
      const db = Math.round((u * 76 - 70) * 10) / 10;
      set(db <= -69.5 ? -70 : db);
    };
    at(e);
    el.onpointermove = (ev) => { if (ev.buttons) at(ev); };
    el.onpointerup = () => { el.onpointermove = null; };
  }
  function panDrag(e: PointerEvent, i: number) {
    if (!primary(e)) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let x = e.clientX;
    el.onpointermove = (ev) => {
      if (!ev.buttons) return;
      const d = (ev.clientX - x) / (ev.shiftKey ? 400 : 100);
      x = ev.clientX;
      store.editTrack(i, (t) => ({ ...t, pan: Math.min(1, Math.max(-1, t.pan + d)) }), { coalesce: `pan:${i}` });
    };
    el.onpointerup = () => { el.onpointermove = null; };
  }

  $effect(() => {
    store.keyHandlers.centre = (e) => {
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'ArrowRight') { store.track = (store.track + (k === 'ArrowRight' ? 1 : -1) + TRACKS) % TRACKS; store.deviceSlot = 0; store.page = 0; return true; }
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        const d = (k === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 0.1 : 1);
        store.editTrack(store.track, (t) => ({ ...t, volume: Math.min(6, Math.max(-70, t.volume + d)) }), { coalesce: `vol:${store.track}` });
        return true;
      }
      return false;
    };
    return () => { delete store.keyHandlers.centre; };
  });

  function stripMenu(e: MouseEvent, i: number) {
    const t = store.project.tracks[i]!;
    store.track = i;
    openMenu(store, e, `track · ${t.name}`, [
      { label: 'Volume to -6 dB', run: () => store.editTrack(i, (x) => ({ ...x, volume: -6 })) },
      { label: 'Pan to centre', run: () => store.editTrack(i, (x) => ({ ...x, pan: 0 })) },
      SEP,
      ...trackMenu(store, i),
    ]);
  }
  function stripDrag(e: PointerEvent, i: number) {
    const t = store.project.tracks[i]!;
    dragGesture(store, e, { ghost: { label: t.name, color: t.color }, resolve: (el) => trackTarget(store, el, i) });
  }
  function modDrag(e: PointerEvent, i: number, slot: number, d: DeviceRef) {
    const from = { track: i, slot };
    dragGesture(store, e, {
      ghost: { label: store.hello(d)?.name ?? d.kind, color: slot === 0 ? store.project.tracks[i]!.color : 'var(--green)' },
      resolve: (el, x, y) => moduleTarget(store, el, x, y, slot === 0 ? 'instrument' : 'effect', (to, copy) => store.dropModule(from, to, copy), from),
    });
  }
</script>

<div class="mix">
  {#each store.project.tracks as t, i (t.id)}
    {@const sel = store.track === i}
    <div class="ch" class:sel style:--c={t.color}>
      <button class="hd" data-drop-track={i} data-menu title="Drag to move · ⌥-drag to copy · right-click for more" onpointerdown={(e) => stripDrag(e, i)} oncontextmenu={(e) => stripMenu(e, i)} onclick={() => { if (dragJustEnded()) return; store.track = i; store.deviceSlot = 0; store.page = 0; }}><b>{t.name}</b><span>{store.hello(t.instrument)?.name ?? ''}</span></button>
      <div class="chain">
        {#each [t.instrument, ...t.effects] as d, slot (d?.id ?? `e${slot}`)}
          {#if d}
            {@const info = store.info(d)}
            <button class="mod" class:bypass={d.bypass} data-drop-chain="{i}:{slot}" data-drop-axis="y" data-menu
              onpointerdown={(e) => modDrag(e, i, slot, d)} oncontextmenu={(e) => { store.track = i; store.selectModule(slot); openMenu(store, e, `module · ${store.hello(d)?.name ?? d.kind}`, moduleMenu(store, i, slot, d)); }}
              onclick={() => { if (dragJustEnded()) return; store.track = i; store.selectModule(slot); store.setLayout((l) => ({ ...l, right: { ...l.right, open: true } })); }}>
              <span class="dot" class:ok={info?.status === 'streaming'} class:bad={info?.status === 'stopped'}></span>{store.hello(d)?.name ?? d.kind.slice(0, 10)}
            </button>
          {/if}
        {/each}
      </div>
      <div class="row"><span class="label">PAN</span><button class="pan" title="Drag sideways · double-click centres" onpointerdown={(e) => panDrag(e, i)} ondblclick={() => store.editTrack(i, (x) => ({ ...x, pan: 0 }))}>{fmtPan(t.pan)}</button></div>
      <div class="fader">
        <div class="scale">{#each SCALE as s (s)}<span>{s}</span>{/each}</div>
        <div class="track" data-midi-target={`volume:${i}`} role="slider" tabindex="-1" aria-label={`${t.name} volume`} aria-valuenow={t.volume} aria-valuemin={-70} aria-valuemax={6}
          onpointerdown={(e) => drag(e, (db) => store.editTrack(i, (x) => ({ ...x, volume: db }), { coalesce: `vol:${i}` }))}
          ondblclick={() => store.editTrack(i, (x) => ({ ...x, volume: -6 }))}>
          <div class="lvl" style:height={`${meterPct(store.meters.peaks[i] ?? 0)}%`}></div>
          <div class="cap" style:bottom={`calc(${pos(t.volume) * 100}% - 5px)`}></div>
        </div>
        <span class="starve">{store.meters.starved[i] ? `${store.meters.starved[i]} late` : ''}</span>
      </div>
      <b class="v">{fmtVol(t.volume)}</b>
      <div class="ms">
        <button class:mute={t.mute} aria-pressed={t.mute} aria-label={`Mute ${t.name}`} onclick={() => store.editTrack(i, (x) => ({ ...x, mute: !x.mute }))}>M</button>
        <button class:solo={t.solo} aria-pressed={t.solo} aria-label={`Solo ${t.name}`} onclick={() => store.editTrack(i, (x) => ({ ...x, solo: !x.solo }))}>S</button>
      </div>
    </div>
  {/each}
  <div class="ch master">
    <span class="mh">MASTER</span>
    <div class="fader">
      <div class="lr">
        <div class="m"><div style:height={`${meterPct(store.meters.master[0])}%`}></div></div>
        <div class="m"><div style:height={`${meterPct(store.meters.master[1])}%`}></div></div>
      </div>
      <div class="track" role="slider" tabindex="-1" aria-label="Master volume" aria-valuenow={store.project.masterVolume ?? 0} aria-valuemin={-70} aria-valuemax={6}
        onpointerdown={(e) => drag(e, (db) => store.setMaster(db))} ondblclick={() => store.setMaster(0)}>
        <div class="cap" style:bottom={`calc(${pos(store.project.masterVolume ?? 0) * 100}% - 5px)`}></div>
      </div>
    </div>
    <b class="v">{fmtVol(store.project.masterVolume ?? 0)} dB</b>
  </div>
</div>

<style>
  .mix { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)) 110px; gap: 1px; background: var(--line); font-family: var(--mono); font-size: 10px; }
  .ch { background: var(--panel); display: flex; flex-direction: column; min-height: 0; min-width: 0; }
  .ch.sel { background: #141419; }
  .hd { height: 24px; display: flex; align-items: center; gap: 6px; padding: 0 8px; border: 0; background: var(--card); text-align: left; }
  .sel .hd { background: var(--c); color: var(--ground); }
  .hd b { font-family: var(--sans); font-size: 13px; }
  .hd span { margin-left: auto; font-size: 9px; opacity: 0.75; }
  .chain { padding: 5px 6px; display: flex; flex-direction: column; gap: 2px; border-bottom: 1px solid #1C1C22; min-height: 50px; }
  .mod { height: 18px; display: flex; align-items: center; gap: 5px; padding: 0 5px; border: 0; background: var(--card); border-radius: 2px; font: 600 10px var(--mono); text-align: left; white-space: nowrap; overflow: hidden; }
  .mod.bypass { opacity: 0.45; text-decoration: line-through; }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--blue); flex-shrink: 0; }
  .dot.ok { background: var(--green); }
  .dot.bad { background: var(--pink); }
  .row { display: flex; justify-content: space-between; align-items: center; padding: 5px 8px; border-bottom: 1px solid #1C1C22; }
  .pan { border: 0; background: none; font: 800 11px var(--mono); cursor: ew-resize; touch-action: none; }
  .fader { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 22px 1fr; gap: 6px; padding: 8px; }
  .scale { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; font-size: 9px; color: #5A5A66; }
  .track { position: relative; background: #050507; border: 1px solid var(--line2); border-radius: 3px; cursor: ns-resize; touch-action: none; }
  .lvl { position: absolute; left: 3px; right: 3px; bottom: 3px; max-height: calc(100% - 6px); background: var(--c); opacity: 0.85; }
  .cap { position: absolute; left: -5px; right: -5px; height: 10px; background: var(--text); border-radius: 2px; }
  .starve { align-self: end; font-size: 9px; color: var(--yellow); }
  .v { text-align: center; font-size: 12px; padding: 2px 0; }
  .ms { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; padding: 4px 8px 6px; }
  .ms button { height: 20px; border: 0; border-radius: 2px; background: var(--line2); font: 800 9px var(--mono); }
  .ms .mute { background: var(--yellow); color: var(--ground); }
  .ms .solo { background: var(--blue); color: var(--ground); }
  .master { padding: 0 8px 8px; }
  .mh { padding: 6px 0; font-size: 9px; letter-spacing: 0.12em; color: var(--orange); font-weight: 800; }
  .master .fader { grid-template-columns: 1fr 22px; padding: 0; }
  .master .cap { background: var(--orange); }
  .lr { display: flex; gap: 3px; justify-content: center; }
  .m { width: 10px; background: #050507; border: 1px solid var(--line2); display: flex; align-items: flex-end; }
  .m div { width: 100%; background: var(--orange); }
</style>
