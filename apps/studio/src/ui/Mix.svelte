<script lang="ts">
  import type { DeviceRef } from '@wubl/engine';
  import { dragGesture, dragJustEnded, openMenu, primary, SEP } from './gesture.ts';
  import { moduleMenu, moduleTarget, trackMenu, trackTarget } from './menus.ts';
  import { MASTER_CHAIN, RETURN_A, TRACKS, chainEffects, sendOf } from '@wubl/engine';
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

  const RET_COLORS = ['#19D3E6', '#FF3DA8'];
  const mfx = $derived(store.project.masterEffects ?? []);
  const knobDeg = (db: number) => Math.round(pos(db) * 270 - 135);

  /** Drag a send knob up or down (⇧ fine); one drag is one undo step. */
  function sendDrag(e: PointerEvent, i: number, r: number) {
    if (!primary(e)) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let y = e.clientY;
    const start = sendOf(store.project.tracks[i]!, r)?.db ?? -70;
    let db = start <= -70 ? -40 : start;
    el.onpointermove = (ev) => {
      if (!ev.buttons) return;
      db = Math.min(6, Math.max(-70, db + (y - ev.clientY) * (ev.shiftKey ? 0.1 : 0.5)));
      y = ev.clientY;
      store.setSend(i, r, { db: db <= -69.5 ? -70 : db }, `send:${i}:${r}`);
    };
    el.onpointerup = () => { el.onpointermove = null; };
  }
  function sendMenu(e: MouseEvent, i: number, r: number) {
    const t = store.project.tracks[i]!;
    const s = sendOf(t, r);
    const name = store.returnBus(r).name;
    openMenu(store, e, `send ${name} · ${t.name}`, [
      { label: 'Post-fader', hint: 'follows volume', on: !!s && !s.pre, run: () => store.setSend(i, r, { pre: false }) },
      { label: 'Pre-fader', hint: 'ignores volume', on: !!s?.pre, run: () => store.setSend(i, r, { pre: true }) },
      SEP,
      { label: 'Send to -6 dB', run: () => store.setSend(i, r, { db: -6 }) },
      { label: 'Send off', hint: 'dbl-click', run: s ? () => store.setSend(i, r, { db: -70 }) : undefined },
      SEP,
      { label: `Open return ${name}`, hint: 'its chain', run: () => openBus(RETURN_A + r) },
    ]);
  }
  /** Select a return or the master and show its chain in the editor pane. */
  function openBus(chain: number, slot = 1) {
    store.selectBus(chain, slot);
    store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: 'chain' } }));
  }
  function busMenu(e: MouseEvent, chain: number) {
    const r = chain - RETURN_A;
    const fx = chainEffects(store.project, chain) ?? [];
    openBus(chain);
    openMenu(store, e, chain === MASTER_CHAIN ? 'master' : `return · ${store.returnBus(r).name}`, [
      ...(chain === MASTER_CHAIN ? [{ label: 'Volume to 0 dB', run: () => store.setMaster(0) }] : [
        { label: 'Volume to 0 dB', run: () => store.setReturn(r, { volume: 0 }) },
        { label: 'Pan to centre', run: () => store.setReturn(r, { pan: 0 }) },
      ]),
      SEP,
      { label: 'Clear chain', danger: true, run: fx.length ? () => store.clearChain(chain) : undefined },
    ]);
  }
  function retPanDrag(e: PointerEvent, r: number) {
    if (!primary(e)) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let x = e.clientX;
    el.onpointermove = (ev) => {
      if (!ev.buttons) return;
      const d = (ev.clientX - x) / (ev.shiftKey ? 400 : 100);
      x = ev.clientX;
      store.setReturn(r, { pan: store.returnBus(r).pan + d }, `rpan:${r}`);
    };
    el.onpointerup = () => { el.onpointermove = null; };
  }
  /** Strips in key order: tracks 1–8, return A, return B, master. */
  const STRIPS = TRACKS + 3;

  $effect(() => {
    store.keyHandlers.centre = (e) => {
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        const at = (store.chain + (k === 'ArrowRight' ? 1 : -1) + STRIPS) % STRIPS;
        if (at < TRACKS) { store.track = at; store.deviceSlot = 0; store.page = 0; } else store.selectBus(at);
        return true;
      }
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        const d = (k === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 0.1 : 1);
        const c = store.chain;
        if (c === MASTER_CHAIN) store.setMaster((store.project.masterVolume ?? 0) + d);
        else if (c >= RETURN_A) store.setReturn(c - RETURN_A, { volume: store.returnBus(c - RETURN_A).volume + d }, `rvol:${c}`);
        else store.editTrack(c, (t) => ({ ...t, volume: Math.min(6, Math.max(-70, t.volume + d)) }), { coalesce: `vol:${c}` });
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
    {@const sel = store.chain === i}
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
      <div class="sends">
        {#each [0, 1] as r (r)}
          {@const s = sendOf(t, r)}
          {@const name = store.returnBus(r).name}
          <button class="send" data-send={`${i}:${r}`} style:--rc={RET_COLORS[r]} aria-label={`Send ${name} ${s ? `${s.db.toFixed(1)} dB${s.pre ? ' pre-fader' : ''}` : 'off'}`} title="Drag up or down · ⇧ fine · double-click: off · right-click: pre / post" data-menu
            onpointerdown={(e) => sendDrag(e, i, r)} ondblclick={() => store.setSend(i, r, { db: -70 })} oncontextmenu={(e) => sendMenu(e, i, r)}>
            <span class="knob" class:on={!!s} style:transform={s ? `rotate(${knobDeg(s.db)}deg)` : undefined}></span>
            <span class="sv"><b class:on={!!s}>{name}{#if s?.pre}<i>·PRE</i>{/if}</b><span>{s ? fmtVol(s.db) : 'off'}</span></span>
          </button>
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
  {#each [0, 1] as r (r)}
    {@const b = store.returnBus(r)}
    {@const chain = RETURN_A + r}
    {@const feeds = store.project.tracks.filter((t) => sendOf(t, r)).length}
    <div class="ch ret" class:sel={store.chain === chain} style:--c={b.color} data-return={b.name}>
      <button class="hd" data-drop-track={chain} data-menu title="Select · right-click for more" onclick={() => openBus(chain)} oncontextmenu={(e) => busMenu(e, chain)}><b>{b.name}</b><span>RETURN</span></button>
      <div class="chain">
        {#each [0, 1] as k (k)}
          {@const d = b.effects[k]}
          {#if d}
            {@const info = store.info(d)}
            <button class="mod" class:bypass={d.bypass} data-drop-chain="{chain}:{k + 1}" data-drop-axis="y" data-menu
              onpointerdown={(e) => modDrag(e, chain, k + 1, d)} oncontextmenu={(e) => { openBus(chain, k + 1); openMenu(store, e, `module · ${store.hello(d)?.name ?? d.kind}`, moduleMenu(store, chain, k + 1, d)); }}
              onclick={() => { if (!dragJustEnded()) openBus(chain, k + 1); }}>
              <span class="dot" class:ok={info?.status === 'streaming'} class:bad={info?.status === 'stopped'}></span>{store.hello(d)?.name ?? d.kind.slice(0, 10)}
            </button>
          {:else}
            <button class="mod free" data-drop-chain="{chain}:{k + 1}" data-drop-axis="y" title="Drop an effect here, or select and pick one in the browser" onclick={() => openBus(chain, k + 1)}>+ effect</button>
          {/if}
        {/each}
      </div>
      <div class="sends in"><span class="label">IN ← {feeds} SEND{feeds === 1 ? '' : 'S'}</span></div>
      <div class="row"><span class="label">PAN</span><button class="pan" title="Drag sideways · double-click centres" onpointerdown={(e) => retPanDrag(e, r)} ondblclick={() => store.setReturn(r, { pan: 0 })}>{fmtPan(b.pan)}</button></div>
      <div class="fader">
        <div class="scale"></div>
        <div class="track" role="slider" tabindex="-1" aria-label={`Return ${b.name} volume`} aria-valuenow={b.volume} aria-valuemin={-70} aria-valuemax={6}
          onpointerdown={(e) => drag(e, (db) => store.setReturn(r, { volume: db }, `rvol:${chain}`))} ondblclick={() => store.setReturn(r, { volume: 0 })}>
          <div class="lvl" style:height={`${meterPct(store.meters.peaks[chain] ?? 0)}%`}></div>
          <div class="cap" style:bottom={`calc(${pos(b.volume) * 100}% - 5px)`}></div>
        </div>
      </div>
      <b class="v">{fmtVol(b.volume)}</b>
      <div class="ms">
        <button class:mute={b.mute} aria-pressed={b.mute} aria-label={`Mute return ${b.name}`} onclick={() => store.setReturn(r, { mute: !b.mute })}>M</button>
        <button class:solo={b.solo} aria-pressed={b.solo} aria-label={`Solo return ${b.name}`} onclick={() => store.setReturn(r, { solo: !b.solo })}>S</button>
      </div>
    </div>
  {/each}
  <div class="ch master" class:sel={store.chain === MASTER_CHAIN}>
    <button class="mh" data-drop-track={MASTER_CHAIN} data-menu title="Select · right-click for more" onclick={() => openBus(MASTER_CHAIN)} oncontextmenu={(e) => busMenu(e, MASTER_CHAIN)}>MASTER</button>
    <div class="mchain">
      <span class="label">CHAIN {mfx.length}/2</span>
      {#each [0, 1] as k (k)}
        {@const d = mfx[k]}
        {#if d}
          {@const info = store.info(d)}
          <button class="mod" class:bypass={d.bypass} data-drop-chain="{MASTER_CHAIN}:{k + 1}" data-drop-axis="y" data-menu
            onpointerdown={(e) => modDrag(e, MASTER_CHAIN, k + 1, d)} oncontextmenu={(e) => { openBus(MASTER_CHAIN, k + 1); openMenu(store, e, `module · ${store.hello(d)?.name ?? d.kind}`, moduleMenu(store, MASTER_CHAIN, k + 1, d)); }}
            onclick={() => { if (!dragJustEnded()) openBus(MASTER_CHAIN, k + 1); }}>
            <span class="dot" class:ok={info?.status === 'streaming'} class:bad={info?.status === 'stopped'}></span>{store.hello(d)?.name ?? d.kind.slice(0, 10)}
          </button>
        {:else}
          <button class="mod free" data-drop-chain="{MASTER_CHAIN}:{k + 1}" data-drop-axis="y" title="Drop an effect here, or select and pick one in the browser" onclick={() => openBus(MASTER_CHAIN, k + 1)}>+ effect</button>
        {/if}
      {/each}
    </div>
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
  .mix { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)) 86px 86px 118px; gap: 1px; background: var(--line); font-family: var(--mono); font-size: 10px; }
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
  .sends { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 4px 6px; border-bottom: 1px solid #1C1C22; min-height: 31px; align-items: center; }
  .sends.in { display: flex; }
  .sends.in .label { font-size: 8px; }
  .send { display: flex; align-items: center; gap: 3px; border: 0; background: none; padding: 0; min-width: 0; cursor: ns-resize; touch-action: none; text-align: left; }
  .knob { width: 16px; height: 16px; flex-shrink: 0; border-radius: 50%; border: 2px solid var(--line2); }
  .knob.on { border-color: var(--rc); border-right-color: var(--line2); }
  .sv { display: flex; flex-direction: column; line-height: 1.1; min-width: 0; font-size: 9px; }
  .sv b { font-weight: 800; color: #5A5A66; white-space: nowrap; }
  .sv b.on { color: var(--rc); }
  .sv i { font-style: normal; color: var(--yellow); }
  .sv span { color: var(--soft); white-space: nowrap; }
  .ret { background: #0D0D11; }
  .ret .hd b { color: var(--c); }
  .ret.sel .hd b { color: var(--ground); }
  .ret .hd span { font-size: 8px; letter-spacing: 0.1em; }
  .mod.free { background: transparent; border: 1px dashed var(--line2); color: var(--muted); font-weight: 600; }
  .ret .fader, .master .fader { grid-template-columns: 1fr 22px 1fr; }
  .master { padding: 0 7px 8px; }
  .master.sel { background: #141419; }
  .mh { padding: 6px 0 4px; border: 0; background: none; text-align: left; font: 800 9px var(--mono); letter-spacing: 0.12em; color: var(--orange); }
  .mchain { background: var(--card); border: 1px solid var(--line2); border-radius: 3px; padding: 4px; display: flex; flex-direction: column; gap: 2px; margin-bottom: 4px; }
  .mchain .label { font-size: 8px; }
  .mchain .mod { background: var(--panel); }
  .master .fader { grid-template-columns: 1fr 22px; padding: 4px 0 0; }
  .master .cap { background: var(--orange); }
  .lr { display: flex; gap: 3px; justify-content: center; }
  .m { width: 10px; background: #050507; border: 1px solid var(--line2); display: flex; align-items: flex-end; }
  .m div { width: 100%; background: var(--orange); }
</style>
