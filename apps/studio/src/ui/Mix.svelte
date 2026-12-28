<script lang="ts">
  import { retainedPointer } from './retained-pointer.ts';
  import { retainedReads } from './retained-reads.ts';
  import { emptyTrackHint } from '../track-projection.ts';
  import { dragGesture, dragJustEnded, openMenu, primary, SEP } from './gesture.ts';
  import { moduleMenu, moduleTarget, trackMenu, trackTarget } from './menus.ts';
  import { FILTER_MAX, FILTER_MIN, MASTER_CHAIN, MAX_RETURNS, MAX_TRACKS, RETURN_A, WIDTH_MAX, chainCapacity, chainEffects, returnsOf, sendOf, type DeviceRef, type StripSettings, type Track } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';

  let { store: source, active = true }: { store: Store; active?: boolean } = $props();
  const store = $derived(retainedReads(source, () => active));
  const pointer = retainedPointer();
  let mix: HTMLDivElement | undefined = $state();
  let scrollLeft = 0, scrollTop = 0;
  export function saveScroll() {
    if (mix) { scrollLeft = mix.scrollLeft; scrollTop = mix.scrollTop; }
  }
  $effect(() => {
    if (active && mix) { mix.scrollLeft = scrollLeft; mix.scrollTop = scrollTop; }
  });
  const pos = (v: number) => Math.max(0, Math.min(1, (v + 70) / 76)); // -70..+6 dB
  const fmtVol = (v: number) => (v <= -70 ? '-inf' : v.toFixed(1));
  const fmtPan = (p: number) => (Math.abs(p) < 0.01 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 50)}`);
  // The meter has a fixed layout. Only its foreground transform changes during playback.
  const meterScale = (peak: number) => peak > 0 ? Math.min(1, Math.max(0, (20 * Math.log10(peak) + 60) / 60)) : 0;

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

  // ---- strip tone and width (HP, LP, W): drag up or down (⇧ fine), double-click resets.
  type Tone = 'hpf' | 'lpf' | 'width';
  /** A cutoff's place on a log scale, 20 Hz → 0 .. 20 kHz → 1. */
  const hzU = (hz: number) => Math.log(hz / FILTER_MIN) / Math.log(FILTER_MAX / FILTER_MIN);
  const uHz = (u: number) => Math.round(FILTER_MIN * (FILTER_MAX / FILTER_MIN) ** u);
  const fmtHz = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)}k` : String(Math.round(hz)));
  const cutoff = (hz: number | undefined) => hz === undefined ? 'off' : fmtHz(hz);
  const stripOf = (chain: number): StripSettings => (chain >= RETURN_A ? store.returnBus(chain - RETURN_A) : store.project.tracks[chain]!) ?? {};
  function toneDrag(e: PointerEvent, chain: number, k: Tone) {
    if (!primary(e)) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const s0 = stripOf(chain);
    let u = k === 'width' ? (s0.width ?? 1) / WIDTH_MAX : k === 'hpf' ? (s0.hpf === undefined ? 0 : hzU(s0.hpf)) : (s0.lpf === undefined ? 1 : hzU(s0.lpf));
    let y = e.clientY;
    el.onpointermove = (ev) => {
      if (!ev.buttons) return;
      u = Math.min(1, Math.max(0, u + (y - ev.clientY) / (ev.shiftKey ? 800 : 200)));
      y = ev.clientY;
      const v = k === 'width' ? Math.round(u * WIDTH_MAX * 100) / 100 : k === 'hpf' ? (u <= 0 ? null : uHz(u)) : u >= 1 ? null : uHz(u);
      store.setStrip(chain, { [k]: v }, `tone:${k}:${chain}`);
    };
    el.onpointerup = () => { el.onpointermove = null; };
  }
  /** A chain's latency (frames), recomputed when the modules or the project change. */
  const latOf = (chain: number) => { void store.devices; void store.project; return store.chainLatency(chain); };
  const fmtLat = (f: number) => `${(f / 48).toFixed(1)} ms`;

  const rets = $derived(returnsOf(store.project));
  const mfx = $derived(store.project.masterEffects ?? []);
  // A return or track edit changes the send row. Build the labels and knob
  // positions together instead of subscribing each field separately.
  const sendsFor = (track: Track) => rets.map(({ id, color, name }, r) => {
    const send = sendOf(track, r);
    return {
      id, color, name, on: !!send, pre: send?.pre,
      label: `Send ${name} ${send ? `${send.db.toFixed(1)} dB${send.pre ? ' pre-fader' : ''}` : 'off'}`,
      transform: send ? `rotate(${Math.round(pos(send.db) * 270 - 135)}deg)` : undefined,
      volume: send ? fmtVol(send.db) : 'off',
    };
  });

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
      ...(chain === MASTER_CHAIN ? [] : [{ label: 'Remove return', danger: true, run: rets.length > 1 ? () => store.removeReturn(r) : undefined }]),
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
  /** Strips in key order: every track (and group), every return, then the master. */
  const order = $derived([...store.project.tracks.map((_, i) => i), ...rets.map((_, r) => RETURN_A + r), MASTER_CHAIN]);
  /** How many module rows a strip's chain shows: instrument and effects, plus its "+ effect" slot. */
  const chainRows = (chain: number) => {
    if (chain < RETURN_A) { const t = store.project.tracks[chain]!; return (t.instrument ? 1 : 0) + t.effects.length + (t.group && t.effects.length < chainCapacity(chain) ? 1 : 0); }
    return Math.min(chainCapacity(chain), (chainEffects(store.project, chain) ?? []).length + 1);
  };
  /** Every strip shares one row layout: the chain and sends rows are as tall as the busiest strip needs, capped, and scroll past that. */
  const MOD_H = 18, MOD_GAP = 2, SEND_H = 22, SEND_GAP = 3;
  const fxRows = $derived(Math.min(4, Math.max(2, ...order.map(chainRows))));
  const sendRows = $derived(Math.min(2, Math.max(1, Math.ceil(rets.length / 2))));
  const fxH = $derived(fxRows * MOD_H + (fxRows - 1) * MOD_GAP + 11);
  const sendH = $derived(sendRows * SEND_H + (sendRows - 1) * SEND_GAP + 9);

  // Capture non-bubbling events once for the mixer. Moving between children
  // of the same button must not restart its label's scroll.
  function watchLabels(node: HTMLElement) {
    const controller = new AbortController();
    node.addEventListener('pointerenter', marquee, { capture: true, signal: controller.signal });
    node.addEventListener('pointerleave', marquee, { capture: true, signal: controller.signal });
    return { destroy: () => controller.abort() };
  }
  function marquee(event: PointerEvent) {
    const button = event.target;
    if (!(button instanceof HTMLButtonElement)) return;
    const label = button.querySelector<HTMLElement>('.nm');
    if (!label) return;
    if (event.type === 'pointerleave') { label.classList.remove('run'); return; }
    const distance = label.scrollWidth - label.clientWidth;
    if (distance <= 1) return;
    label.style.setProperty('--shift', `${-distance}px`);
    label.style.setProperty('--dur', `${Math.max(0.6, distance / 28).toFixed(2)}s`);
    label.classList.add('run');
  }
  /** Clicking a module on a frozen track says why it can't change instead. */
  const thawed = (i: number) => !store.frozenGuard(i);

  $effect(() => { if (!active) pointer.cancel(); });

  $effect(() => {
    if (!active) return;
    const handler = (e: KeyboardEvent) => {
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        const n = order.length;
        const at = order[(Math.max(0, order.indexOf(store.chain)) + (k === 'ArrowRight' ? 1 : -1) + n) % n]!;
        if (at < RETURN_A) { store.track = at; store.deviceSlot = 0; store.page = 0; } else store.selectBus(at);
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
    store.keyHandlers.centre = handler;
    return () => { if (store.keyHandlers.centre === handler) delete store.keyHandlers.centre; };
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

<!-- Fixed strip controls and markings can be cloned as a single template.
     Only the values change. No keyed lists or per-mark effects are needed. -->
{#snippet scale()}
  <div class="scale"><span>+6</span><span>0</span><span>-12</span><span>-24</span><span>-48</span><span>-∞</span></div>
{/snippet}

{#snippet tone(chain: number, strip: StripSettings)}
  {@const high = cutoff(strip.hpf)}
  {@const low = cutoff(strip.lpf)}
  {@const width = `${Math.round((strip.width ?? 1) * 100)}%`}
  <div class="tone" data-tone-strip={chain}>
    <button class="tn" class:on={strip.hpf !== undefined} data-tone="hpf:{chain}" aria-label="High-pass {high}"
      title="High-pass (12 dB/oct): drag up · ⇧ fine · double-click: off"
      onpointerdown={(e) => toneDrag(e, chain, 'hpf')} ondblclick={() => store.setStrip(chain, { hpf: null })}>
      <span>HP</span><b>{high}</b>
    </button>
    <button class="tn" class:on={strip.lpf !== undefined} data-tone="lpf:{chain}" aria-label="Low-pass {low}"
      title="Low-pass (12 dB/oct): drag down · ⇧ fine · double-click: off"
      onpointerdown={(e) => toneDrag(e, chain, 'lpf')} ondblclick={() => store.setStrip(chain, { lpf: null })}>
      <span>LP</span><b>{low}</b>
    </button>
    <button class="tn" class:on={strip.width !== undefined} data-tone="width:{chain}" aria-label="Width {width}"
      title="Stereo width: 0% mono · 100% as is · 200% wide · drag · double-click: 100%"
      onpointerdown={(e) => toneDrag(e, chain, 'width')} ondblclick={() => store.setStrip(chain, { width: null })}>
      <span>W</span><b>{width}</b>
    </button>
  </div>
{/snippet}

<div class="mix" use:watchLabels bind:this={mix} hidden={!active} inert={!active} onpointerdowncapture={pointer.down} onpointerupcapture={pointer.up}
  style:--fx-h={`${fxH}px`} style:--send-h={`${sendH}px`}>
  {#each store.project.tracks as t, i (t.id)}
    {@const sel = store.chain === i}
    {@const grp = t.output ? store.project.tracks.find(g => g.id === t.output && g.group) : null}
    {@const outs = store.outputChoices(i)}
    <div class="ch" class:sel class:group={t.group} class:frozen={!!t.frozen} style:--c={t.color} style:--g={grp?.color} data-strip={i}>
      <button class="hd" data-drop-track={i} data-menu title={`${t.name}${t.group ? ' · group' : ''} · drag to move · ⌥-drag to copy · right-click for more`} onpointerdown={(e) => stripDrag(e, i)} oncontextmenu={(e) => stripMenu(e, i)} onclick={() => { if (dragJustEnded()) return; store.track = i; store.deviceSlot = 0; store.page = 0; }}>{#if t.group}<i class="fold" aria-hidden="true"></i>{/if}<b class="nm">{t.name}</b></button>
      {#if grp}<div class="member" title={`In group ${grp.name}`}></div>{/if}
      {#if store.freezing === t.id}<div class="frz busy">FREEZING…<button class="frz-x" data-freeze-cancel title="Stop freezing: the track stays as it was" aria-label="Stop freezing" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); store.cancelRender(); }}>✕</button></div>{:else if t.frozen}<div class="frz" title="Frozen: plays its rendered audio · unfreeze to change its modules">❄ FROZEN</div>{/if}
      <div class="chain">
        {#each t.instrument ? [t.instrument, ...t.effects] : t.effects as d, j (d.id)}
          {@const slot = t.instrument ? j : j + 1}
          {@const info = store.info(d)}
          {@const name = info?.hello?.name ?? d.kind}
          <button class="mod" class:bypass={d.bypass} class:off={!!t.frozen} data-drop-chain="{i}:{slot}" data-drop-axis="y" data-menu title={name}
            onpointerdown={(e) => { if (!t.frozen) modDrag(e, i, slot, d); }} oncontextmenu={(e) => { store.track = i; store.selectModule(slot); if (thawed(i)) openMenu(store, e, `module · ${name}`, moduleMenu(store, i, slot, d)); else e.preventDefault(); }}
            onclick={() => { if (dragJustEnded() || !thawed(i)) return; store.track = i; store.selectModule(slot); store.setLayout((l) => ({ ...l, right: { ...l.right, open: true } })); }}>
            <span class="dot" class:ok={info?.status === 'streaming'} class:bad={info?.status === 'stopped'}></span><span class="nm">{name}</span>{#if slot > 0 && (d.ms || d.mix !== undefined)}<i class="shape" title={`${d.ms ? `${d.ms} only` : 'stereo'} · ${Math.round((d.mix ?? 1) * 100)}% wet`}>{d.ms ? (d.ms === 'mid' ? 'M' : 'S') : ''}{d.mix !== undefined ? ` ${Math.round(d.mix * 100)}%` : ''}</i>{/if}
          </button>
        {/each}
        {#if t.group && t.effects.length < chainCapacity(i)}
          <button class="mod free" data-drop-chain="{i}:{t.effects.length + 1}" data-drop-axis="y" title="Drop an effect here, or select and pick one in the browser · groups take effects only" onclick={() => { store.track = i; store.selectModule(t.effects.length + 1); }}>+ effect</button>
        {/if}
      </div>
      <label class="out"><span class="label">OUT</span>
        <select aria-label={`${t.name} output`} value={grp?.id ?? ''} onchange={(e) => store.setOutput(i, (e.currentTarget as HTMLSelectElement).value || null)}>
          <option value="">MASTER</option>
          {#each outs as o (o.id)}<option value={o.id}>{o.name.toUpperCase()}</option>{/each}
        </select>
      </label>
      <div class="sends">
        {#each sendsFor(t) as send, r (send.id)}
          <button class="send" data-send={`${i}:${r}`} style:--rc={send.color} aria-label={send.label} title="Drag up or down · ⇧ fine · double-click: off · right-click: pre / post" data-menu
            onpointerdown={(e) => sendDrag(e, i, r)} ondblclick={() => store.setSend(i, r, { db: -70 })} oncontextmenu={(e) => sendMenu(e, i, r)}>
            <span class="knob" class:on={send.on} style:transform={send.transform}></span>
            <span class="sv"><b class:on={send.on}>{send.name}{#if send.pre}<i>·PRE</i>{/if}</b><span>{send.volume}</span></span>
          </button>
        {/each}
      </div>
      {@render tone(i, t)}
      <div class="row"><span class="label">PAN</span>{#if latOf(i) > 0}<span class="lat" data-lat={i} title={`Its modules delay it ${latOf(i)} frames: the studio delays the other strips to match`}>LAT {fmtLat(latOf(i))}</span>{/if}<button class="pan" title="Drag sideways · double-click centres" onpointerdown={(e) => panDrag(e, i)} ondblclick={() => store.editTrack(i, (x) => ({ ...x, pan: 0 }))}>{fmtPan(t.pan)}</button></div>
      <div class="fader">
        {@render scale()}
        <div class="track" data-midi-target={`volume:${i}`} role="slider" tabindex="-1" aria-label={`${t.name} volume`} aria-valuenow={t.volume} aria-valuemin={-70} aria-valuemax={6}
          onpointerdown={(e) => drag(e, (db) => store.editTrack(i, (x) => ({ ...x, volume: db }), { coalesce: `vol:${i}` }))}
          ondblclick={() => store.editTrack(i, (x) => ({ ...x, volume: -6 }))}>
          <div class="lvl" style:transform={`scaleY(${meterScale(store.meters.peaks[i] ?? 0)})`}></div>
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
  {#if store.project.tracks.length < MAX_TRACKS}
    <div class="add">
      <button title={emptyTrackHint(store)} onclick={() => store.addTrack()}>+ TRACK</button>
      <button title="A new group: route tracks into it with OUT" onclick={() => store.addTrack({ group: true })}>+ GROUP</button>
    </div>
  {/if}
  {#snippet busChain(chain: number, fx: readonly DeviceRef[])}
    <div class="chain">
      {#each Array.from({ length: Math.min(chainCapacity(chain), fx.length + 1) }, (_, k) => k) as k (k)}
        {@const d = fx[k]}
        {#if d}
          {@const info = store.info(d)}
          {@const name = info?.hello?.name ?? d.kind}
          <button class="mod" class:bypass={d.bypass} data-drop-chain="{chain}:{k + 1}" data-drop-axis="y" data-menu title={name}
            onpointerdown={(e) => modDrag(e, chain, k + 1, d)} oncontextmenu={(e) => { openBus(chain, k + 1); openMenu(store, e, `module · ${name}`, moduleMenu(store, chain, k + 1, d)); }}
            onclick={() => { if (!dragJustEnded()) openBus(chain, k + 1); }}>
            <span class="dot" class:ok={info?.status === 'streaming'} class:bad={info?.status === 'stopped'}></span><span class="nm">{name}</span>{#if d.ms || d.mix !== undefined}<i class="shape" title={`${d.ms ? `${d.ms} only` : 'stereo'} · ${Math.round((d.mix ?? 1) * 100)}% wet`}>{d.ms ? (d.ms === 'mid' ? 'M' : 'S') : ''}{d.mix !== undefined ? ` ${Math.round(d.mix * 100)}%` : ''}</i>{/if}
          </button>
        {:else}
          <button class="mod free" data-drop-chain="{chain}:{k + 1}" data-drop-axis="y" title="Drop an effect here, or select and pick one in the browser" onclick={() => openBus(chain, k + 1)}>+ effect</button>
        {/if}
      {/each}
    </div>
  {/snippet}
  {#each rets as b, r (b.id)}
    {@const chain = RETURN_A + r}
    {@const feeds = store.project.tracks.filter((t) => sendOf(t, r)).length}
    <div class="ch ret" class:sel={store.chain === chain} style:--c={b.color} data-return={b.name}>
      <button class="hd" data-drop-track={chain} data-menu title={`Return ${b.name} · select · right-click for more`} onclick={() => openBus(chain)} oncontextmenu={(e) => busMenu(e, chain)}><b class="nm">{b.name}</b><span class="tag">RETURN</span></button>
      {@render busChain(chain, b.effects)}
      <div class="out"><span class="label">OUT</span><span class="fixed">MASTER</span></div>
      <div class="sends in"><span class="label">IN ← {feeds} SEND{feeds === 1 ? '' : 'S'}</span></div>
      {@render tone(chain, b)}
      <div class="row"><span class="label">PAN</span>{#if latOf(chain) > 0}<span class="lat" data-lat={chain} title={`Its effects delay it ${latOf(chain)} frames: the studio delays the other strips to match`}>LAT {fmtLat(latOf(chain))}</span>{/if}<button class="pan" title="Drag sideways · double-click centres" onpointerdown={(e) => retPanDrag(e, r)} ondblclick={() => store.setReturn(r, { pan: 0 })}>{fmtPan(b.pan)}</button></div>
      <div class="fader">
        {@render scale()}
        <div class="track" role="slider" tabindex="-1" aria-label={`Return ${b.name} volume`} aria-valuenow={b.volume} aria-valuemin={-70} aria-valuemax={6}
          onpointerdown={(e) => drag(e, (db) => store.setReturn(r, { volume: db }, `rvol:${chain}`))} ondblclick={() => store.setReturn(r, { volume: 0 })}>
          <div class="lvl" style:transform={`scaleY(${meterScale(store.meters.peaks[chain] ?? 0)})`}></div>
          <div class="cap" style:bottom={`calc(${pos(b.volume) * 100}% - 5px)`}></div>
        </div>
        <span class="starve"></span>
      </div>
      <b class="v">{fmtVol(b.volume)}</b>
      <div class="ms">
        <button class:mute={b.mute} aria-pressed={b.mute} aria-label={`Mute return ${b.name}`} onclick={() => store.setReturn(r, { mute: !b.mute })}>M</button>
        <button class:solo={b.solo} aria-pressed={b.solo} aria-label={`Solo return ${b.name}`} onclick={() => store.setReturn(r, { solo: !b.solo })}>S</button>
      </div>
    </div>
  {/each}
  {#if rets.length < MAX_RETURNS}
    <div class="add"><button title="A new return at the end" onclick={() => store.addReturn()}>+ RETURN</button></div>
  {/if}
  <div class="ch master" class:sel={store.chain === MASTER_CHAIN} style:--c="var(--orange)">
    <button class="hd" data-drop-track={MASTER_CHAIN} data-menu title={`Master · ${mfx.length}/${chainCapacity(MASTER_CHAIN)} effects · select · right-click for more`} onclick={() => openBus(MASTER_CHAIN)} oncontextmenu={(e) => busMenu(e, MASTER_CHAIN)}><b class="nm">MASTER</b></button>
    {@render busChain(MASTER_CHAIN, mfx)}
    <div class="out"><span class="label">OUT</span><span class="fixed">STEREO</span></div>
    <div class="sends in"></div>
    <div class="tone"></div>
    <div class="row"><span class="label">L · R</span></div>
    <div class="fader">
      {@render scale()}
      <div class="track" role="slider" tabindex="-1" aria-label="Master volume" aria-valuenow={store.project.masterVolume ?? 0} aria-valuemin={-70} aria-valuemax={6}
        onpointerdown={(e) => drag(e, (db) => store.setMaster(db))} ondblclick={() => store.setMaster(0)}>
        <div class="lvl l" style:transform={`scaleY(${meterScale(store.meters.master[0])})`}></div>
        <div class="lvl r" style:transform={`scaleY(${meterScale(store.meters.master[1])})`}></div>
        <div class="cap" style:bottom={`calc(${pos(store.project.masterVolume ?? 0) * 100}% - 5px)`}></div>
      </div>
      <span class="starve"></span>
    </div>
    <b class="v">{fmtVol(store.project.masterVolume ?? 0)}</b>
    <div class="ms"></div>
  </div>
</div>

<style>
  .mix[hidden] { display: none; }
  .mix { flex: 1; min-height: 0; display: flex; gap: 1px; background: var(--line); font-family: var(--mono); font-size: 10px; overflow: auto; }
  /* One row layout for every strip, master included: rows a strip has no use for stay blank, so headers,
     chains, sends, pans, faders and buttons line up across the whole mixer. */
  /* When the pane is short the chain and sends rows give way (one line each, then they scroll) before the
     fader does; below that the mixer scrolls. Every strip has the same height, so they shrink alike. */
  .ch { position: relative; background: var(--panel); display: grid; grid-template-rows: 24px minmax(29px, var(--fx-h)) 25px minmax(31px, var(--send-h)) 26px 27px minmax(100px, 1fr) 20px 30px; min-height: 286px; min-width: 0; flex: 1 0 92px; }
  /* Each strip has a fixed flex basis and grid. Offscreen strips can skip layout and paint. */
  .ch:not(.master) { content-visibility: auto; }
  .ch.ret, .ch.master { flex: 0 0 92px; background: #0D0D11; }
  .ch.master { position: sticky; right: 0; z-index: 1; box-shadow: -1px 0 0 var(--line); }
  .ch.sel { background: #141419; }
  .add { flex: 0 0 auto; background: var(--panel); display: flex; flex-direction: column; gap: 2px; padding: 5px 4px; }
  .add button { border: 1px dashed var(--line2); background: transparent; color: var(--muted); border-radius: 2px; padding: 3px 5px; font: 700 9px var(--mono); letter-spacing: 0.12em; white-space: nowrap; }
  .add button:hover { color: var(--text); border-color: var(--text); }
  .ch.group { background: #0D0D11; }
  .ch.group .hd { border-top: 2px solid var(--c); }
  .fold { width: 11px; height: 8px; flex-shrink: 0; border: 1.5px solid currentColor; border-radius: 0 1px 1px 1px; position: relative; color: var(--c); }
  .fold::before { content: ''; position: absolute; left: -1.5px; top: -4px; width: 5px; height: 2px; border: 1.5px solid currentColor; border-bottom: 0; border-radius: 1px 1px 0 0; }
  .sel .fold { color: var(--ground); }
  /* Overlays below the header, so a member or frozen strip keeps the same rows as its neighbours. */
  .member { position: absolute; left: 0; right: 0; top: 24px; height: 3px; background: var(--g); z-index: 2; pointer-events: none; }
  .frz { position: absolute; right: 0; top: 27px; z-index: 2; padding: 2px 6px; font: 800 9px var(--mono); letter-spacing: 0.12em; color: var(--ground); background: var(--blue); }
  .frz.busy { background: var(--yellow); }
  .frz-x { margin-left: 4px; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }

  /* Header: the name keeps one line and ellipsises; the tag gives way first. */
  .hd { min-width: 0; display: flex; align-items: center; gap: 6px; padding: 0 8px; border: 0; background: var(--card); text-align: left; overflow: hidden; }
  .sel .hd { background: var(--c); color: var(--ground); }
  .hd .nm { flex: 0 1 auto; min-width: 2.5em; font-family: var(--sans); font-size: 13px; line-height: 16px; }
  .hd .tag { flex: 0 1000 auto; min-width: 0; margin-left: auto; font-size: 9px; opacity: 0.75; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ch.group .hd .nm, .ret .hd .nm, .master .hd .nm { color: var(--c); }
  .ch.group.sel .hd .nm, .ret.sel .hd .nm, .master.sel .hd .nm { color: var(--ground); }
  .ret .hd .tag, .master .hd .tag { font-size: 8px; letter-spacing: 0.1em; }
  .master .hd .nm { font: 800 11px var(--mono); letter-spacing: 0.12em; }
  /* A truncated label scrolls to its end while hovered (see marquee), and snaps back when the pointer leaves. */
  .nm { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .nm:global(.run) { text-overflow: clip; animation: marquee var(--dur) linear 0.25s infinite alternate; }
  @keyframes marquee { 0%, 15% { text-indent: 0; } 85%, 100% { text-indent: var(--shift); } }

  .chain { min-height: 0; padding: 5px 6px; display: flex; flex-direction: column; gap: 2px; border-bottom: 1px solid #1C1C22; overflow-y: auto; scrollbar-width: thin; }
  .mod { flex: 0 0 18px; min-width: 0; display: flex; align-items: center; gap: 5px; padding: 0 5px; border: 0; background: var(--card); border-radius: 2px; font: 600 10px var(--mono); text-align: left; white-space: nowrap; overflow: hidden; }
  .mod .nm { flex: 1; min-width: 0; }
  .mod.bypass { opacity: 0.45; }
  .mod.bypass .nm { text-decoration: line-through; }
  .mod.off { opacity: 0.4; filter: grayscale(1); cursor: not-allowed; }
  .mod.free { background: transparent; border: 1px dashed var(--line2); color: var(--muted); font-weight: 600; }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--blue); flex-shrink: 0; }
  .dot.ok { background: var(--green); }
  .dot.bad { background: var(--pink); }

  .out { min-width: 0; display: flex; align-items: center; gap: 4px; padding: 0 6px; border-bottom: 1px solid #1C1C22; }
  .out select { flex: 1; min-width: 0; height: 18px; background: var(--card); color: var(--text); border: 1px solid var(--line2); border-radius: 2px; font: 700 9px var(--mono); }
  .out .fixed { flex: 1; min-width: 0; padding-left: 5px; font: 700 9px var(--mono); color: var(--soft); }

  .sends { min-height: 0; display: grid; grid-template-columns: 1fr 1fr; grid-auto-rows: 22px; gap: 3px; padding: 4px 6px; border-bottom: 1px solid #1C1C22; overflow-y: auto; scrollbar-width: thin; align-content: start; }
  .sends.in { display: flex; align-items: center; }
  .tone { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 2px; padding: 3px 5px; border-bottom: 1px solid #1C1C22; flex-shrink: 0; }
  .tn { display: flex; flex-direction: column; align-items: center; line-height: 1.1; min-width: 0; padding: 1px 0; border: 0; border-radius: 2px; background: #0B0B0E; cursor: ns-resize; touch-action: none; }
  .tn span { font-size: 8px; font-weight: 800; letter-spacing: 0.08em; color: #5A5A66; }
  .tn b { font-size: 9px; font-weight: 700; color: var(--muted); white-space: nowrap; }
  .tn.on span { color: var(--c); }
  .tn.on b { color: var(--text); }
  .lat { font-size: 8px; font-weight: 800; color: var(--yellow); white-space: nowrap; }
  .shape { margin-left: auto; padding-left: 3px; font-style: normal; font-size: 8px; font-weight: 800; color: var(--yellow); }
  .sends.in .label { font-size: 8px; }
  .send { display: flex; align-items: center; gap: 3px; border: 0; background: none; padding: 0; min-width: 0; cursor: ns-resize; touch-action: none; text-align: left; }
  .knob { width: 16px; height: 16px; flex-shrink: 0; border-radius: 50%; border: 2px solid var(--line2); }
  .knob.on { border-color: var(--rc); border-right-color: var(--line2); }
  .sv { display: flex; flex-direction: column; line-height: 1.1; min-width: 0; font-size: 9px; }
  .sv b { font-weight: 800; color: #5A5A66; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sv b.on { color: var(--rc); }
  .sv i { font-style: normal; color: var(--yellow); }
  .sv span { color: var(--soft); white-space: nowrap; }

  .row { display: flex; justify-content: space-between; align-items: center; padding: 0 8px; border-bottom: 1px solid #1C1C22; }
  .pan { border: 0; background: none; font: 800 11px var(--mono); cursor: ew-resize; touch-action: none; }
  .fader { min-height: 0; display: grid; grid-template-columns: 1fr 22px 1fr; gap: 6px; padding: 8px; }
  .scale { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; font-size: 9px; color: #5A5A66; }
  .track { position: relative; background: #050507; border: 1px solid var(--line2); border-radius: 3px; cursor: ns-resize; touch-action: none; }
  .lvl { position: absolute; left: 3px; right: 3px; bottom: 3px; height: calc(100% - 6px); transform-origin: bottom; background: var(--c); opacity: 0.85; }
  .lvl.l { right: calc(50% + 1px); }
  .lvl.r { left: calc(50% + 1px); }
  .cap { position: absolute; left: -5px; right: -5px; height: 10px; background: var(--text); border-radius: 2px; }
  .master .cap { background: var(--orange); }
  .starve { align-self: end; font-size: 9px; color: var(--yellow); }
  .v { text-align: center; font-size: 12px; line-height: 20px; }
  .ms { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; padding: 4px 8px 6px; }
  .ms button { border: 0; border-radius: 2px; background: var(--line2); font: 800 9px var(--mono); }
  .ms .mute { background: var(--yellow); color: var(--ground); }
  .ms .solo { background: var(--blue); color: var(--ground); }
</style>
