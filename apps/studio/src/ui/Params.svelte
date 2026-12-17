<script lang="ts">
  import { formatParam, paramFromUnit, unitFromParam, type ParamSpec } from '@wubl/protocol';
  import TabStrip from './TabStrip.svelte';
  import type { DeviceRef } from '@wubl/engine';
  import { say, type Store } from '../state.svelte.ts';
  import { ENCODER_COLORS, ENCODER_KEYS } from './keys.ts';
  import SurfaceSlot from './SurfaceSlot.svelte';
  import { openMenu, primary } from './gesture.ts';
  import { paramMenu } from './menus.ts';
  import StateGlyph from './StateGlyph.svelte';
  import { presetGlyph } from './nostr-state.ts';
  import { applyPreset, currentPreset, deletePreset, effective, listPresets, savePreset, stepPreset, type Preset } from '../presets.ts';

  /** Every parameter of every module in the chain, as bar rows. The current page's four rows carry Q W E R. */
  let { store, surface = true }: { store: Store; surface?: boolean } = $props();
  const t = $derived(store.chainView());
  const chain = $derived([t.instrument, ...t.effects]);
  const sel = $derived(store.selectedDevice);
  // The small preview only when the interface isn't already open in its window or its chain card.
  const hasSurface = $derived(!!store.hello(sel)?.surface && !!sel && !store.windows.some((w) => w.id === sel.id) && !(store.cardSurface.includes(sel.id) && store.layout.bottom.open && store.bottomView === 'chain'));
  let curRow = $state(0);

  // Presets live in localStorage, so bump `rev` after a save or delete to re-read them.
  let rev = $state(0);
  let presetOpen = $state<string | null>(null);
  let saveAsName = $state('');
  const presetsOf = (ref: DeviceRef) => { void rev; const h = store.hello(ref); return listPresets(ref.kind, h?.params ?? [], h?.presets); };
  const presetNow = (ref: DeviceRef) => { void rev; const h = store.hello(ref); return currentPreset(ref, h?.params ?? [], h?.presets); };
  const usePreset = (ref: DeviceRef, p: Preset | undefined) => { if (p) applyPreset(store, ref, store.hello(ref)?.params ?? [], p); };
  function savePresetAs(ref: DeviceRef, name: string) {
    const h = store.hello(ref);
    const n = savePreset(ref.kind, name, effective(ref, h?.params ?? []), h?.presets);
    if (n) { rev++; saveAsName = ''; store.flash(`saved preset ${n}`); }
    else store.flash(`${name.trim().toUpperCase() || 'that name'} is a factory preset: save under another name`);
  }

  /** Rows in page order, each page under its own name; colour = position on the page, so each page reads Q W E R. */
  function rowsOf(ref: DeviceRef) {
    const hello = store.hello(ref);
    if (!hello) return [];
    const out: { p: ParamSpec; k: number; page: string | null }[] = [];
    const seen = new Set<string>();
    for (const pg of hello.pages) pg.params.forEach((id, i) => {
      const p = hello.params.find((x) => x.id === id);
      if (p && !seen.has(id)) { seen.add(id); out.push({ p, k: i, page: i === 0 ? pg.name : null }); }
    });
    hello.params.forEach((p, i) => { if (!seen.has(p.id)) out.push({ p, k: i % 4, page: null }); });
    return out;
  }
  const live = (slot: number, id: string) => {
    if (store.deviceSlot !== slot) return -1;
    const page = store.hello(chain[slot] ?? null)?.pages[store.page];
    return page ? page.params.indexOf(id) : -1;
  };

  function drag(ref: DeviceRef, spec: ParamSpec, e: PointerEvent) {
    if (!primary(e)) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const set = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      store.setParam(ref.id, spec.id, paramFromUnit(spec, (ev.clientX - r.left) / r.width));
    };
    set(e);
    el.onpointermove = (ev) => { if (ev.buttons) set(ev); };
    el.onpointerup = () => { el.onpointermove = null; };
  }
  function wheel(ref: DeviceRef, spec: ParamSpec, e: WheelEvent) {
    e.preventDefault();
    const step = spec.options ? 1 / Math.max(1, spec.options.length - 1) : e.shiftKey ? 0.002 : 0.01;
    store.setParam(ref.id, spec.id, paramFromUnit(spec, unitFromParam(spec, store.paramValue(ref, spec)) + (e.deltaY < 0 ? step : -step)));
  }

  const flat = $derived(chain.flatMap((ref, slot) => (ref ? rowsOf(ref).map((r) => ({ ref, slot, spec: r.p })) : [])));
  $effect(() => {
    store.keyHandlers.right = (e) => {
      const k = e.key;
      if (k === 'ArrowDown') { curRow = (curRow + 1) % Math.max(1, flat.length); select(); return true; }
      if (k === 'ArrowUp') { curRow = (curRow - 1 + flat.length) % Math.max(1, flat.length); select(); return true; }
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        const r = flat[curRow];
        if (!r) return true;
        const step = r.spec.options ? 1 / Math.max(1, r.spec.options.length - 1) : e.shiftKey ? 0.005 : 0.03;
        store.setParam(r.ref.id, r.spec.id, paramFromUnit(r.spec, unitFromParam(r.spec, store.paramValue(r.ref, r.spec)) + (k === 'ArrowRight' ? step : -step)));
        return true;
      }
      return false;
    };
    return () => { delete store.keyHandlers.right; };
  });
  function select() {
    const r = flat[curRow];
    if (!r) return;
    store.selectModule(r.slot);
    const hello = store.hello(r.ref);
    const pg = hello?.pages.findIndex((p) => p.params.includes(r.spec.id)) ?? -1;
    if (pg >= 0) store.page = pg;
  }
</script>

{#if surface && hasSurface}<div class="sfix"><SurfaceSlot {store} pri={1} height="110px" /></div>{/if}
<div class="params">
  {#each chain as ref, slot (ref?.id ?? `e${slot}`)}
    {#if ref}
      {@const hello = store.hello(ref)}
      {@const info = store.info(ref)}
      <div class="mh" class:sel={store.deviceSlot === slot}>
        <button class="byp" class:off={ref.bypass} title={ref.bypass ? 'Bypassed: click to turn on' : 'On: click to bypass'} aria-label={`Bypass ${hello?.name ?? ref.kind}`} aria-pressed={!!ref.bypass} onclick={() => store.toggleBypass(ref.id)}></button>
        <button class="mn" style:color={slot === 0 ? t.color : 'var(--green)'} onclick={() => store.selectModule(slot)}>{(hello?.name ?? ref.kind.slice(0, 10)).toUpperCase()}</button>
        <span class="kind">{slot === 0 ? 'INSTRUMENT' : 'EFFECT'}</span>
        <span class="pages">
          <TabStrip {store} items={(hello?.pages ?? []).map((pg, i) => ({ name: pg.name, i }))} key={(x) => x.name} label={(x) => x.name} on={(x) => store.deviceSlot === slot && store.page === x.i} pick={(x) => { store.selectModule(slot); store.page = x.i; }} title={`${hello?.name ?? ref.kind} pages`} gap={2}>
            {#snippet tab(x)}<button class:on={store.deviceSlot === slot && store.page === x.i} onclick={() => { store.selectModule(slot); store.page = x.i; }}>{x.name}</button>{/snippet}
            {#snippet more(n, chosen, open)}<button class:on={!!chosen} title="More pages" aria-label={`${n} more pages`} onclick={open}>{chosen ? chosen.name : ''} ▾{chosen ? '' : ` ${n}`}</button>{/snippet}
          </TabStrip>
        </span>
        <button class="x" aria-label={`Remove ${hello?.name ?? ref.kind}`} title="Remove" onclick={() => store.removeDevice(t.index, slot)}>×</button>
      </div>
      {#if hello && hello.params.length}
        {@const list = presetsOf(ref)}
        {@const now = presetNow(ref)}
        <div class="preset" data-preset={ref.kind}>
          <span class="pl">PRESET</span>
          <button class="pn" title="Presets: pick, save, save as, delete" aria-expanded={presetOpen === ref.id} onclick={() => { presetOpen = presetOpen === ref.id ? null : ref.id; saveAsName = ''; }}>{now ?? 'EDITED'}</button>
          <button class="ps" title="Previous preset" aria-label="Previous preset" onclick={() => usePreset(ref, stepPreset(list, now, -1, hello.params))}>◀</button>
          <button class="ps" title="Next preset" aria-label="Next preset" onclick={() => usePreset(ref, stepPreset(list, now, 1, hello.params))}>▶</button>
        </div>
        {#if presetOpen === ref.id}
          <div class="pmenu" role="menu" aria-label={`Presets · ${hello.name}`}>
            <div class="ph">PRESET · {hello.name.toUpperCase()}</div>
            {#each list as p (p.name)}
              {@const g = presetGlyph(ref.kind, p)}
              <button class="pi" class:on={now === p.name} role="menuitem" onclick={() => usePreset(ref, p)}><span class="dot"></span>{#if g}<StateGlyph state={g} size={10} />{/if}{p.name}<span class="yours">{p.user ? 'yours' : p.factory ? 'factory' : ''}</span></button>
            {/each}
            <div class="pacts">
              <button disabled={!now || now === 'INIT' || !list.find((p) => p.name === now)?.user} title="Overwrite the current preset with these values" onclick={() => now && savePresetAs(ref, now)}>SAVE</button>
              <input bind:value={saveAsName} placeholder="name" maxlength="16" aria-label="New preset name" onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') savePresetAs(ref, saveAsName); }} />
              <button disabled={!saveAsName.trim()} onclick={() => savePresetAs(ref, saveAsName)}>SAVE AS</button>
              <button disabled={!list.find((p) => p.name === now)?.user} onclick={() => { if (now && deletePreset(ref.kind, now)) { rev++; store.flash(`deleted preset ${now}`); } }}>DELETE</button>
            </div>
          </div>
        {/if}
      {/if}
      {#if info?.status === 'stopped'}
        <div class="stopped">Stopped: {say(info.error ?? '')}. Track muted; the song continues. <button onclick={() => void store.studio.reload(ref.id)}>RELOAD</button></div>
      {:else if !hello}
        <div class="wait">handshaking…</div>
      {:else}
        <div class="rows" class:bypassed={ref.bypass}>
          {#each rowsOf(ref) as r (r.p.id)}
            {#if r.page && (hello.pages.length > 1)}<span class="pg" class:on={store.deviceSlot === slot && hello.pages[store.page]?.name === r.page}>{r.page}</span>{/if}
            {@const v = store.paramValue(ref, r.p)}
            {@const li = live(slot, r.p.id)}
            {@const fi = flat.findIndex((x) => x.ref === ref && x.spec.id === r.p.id)}
            <div class="row" data-midi-target={t.bus ? undefined : `param:${store.track}:${slot}:${r.p.id}`} class:live={li >= 0} class:cur={store.focus === 'right' && curRow === fi} role="slider" tabindex="-1"
              aria-label={r.p.name} aria-valuemin={r.p.min} aria-valuemax={r.p.max} aria-valuenow={v} aria-valuetext={formatParam(r.p, v)}
              data-menu oncontextmenu={(e) => openMenu(store, e, `${hello.name} · ${r.p.name}`, paramMenu(store, ref, r.p))}
              ondblclick={() => store.setParam(ref.id, r.p.id, r.p.default)} onwheel={(e) => wheel(ref, r.p, e)}>
              <b class="k" style:color={ENCODER_COLORS[r.k]}>{li >= 0 ? ENCODER_KEYS[li]!.toUpperCase() : ''}</b>
              <span class="n">{r.p.name}</span>
              <span class="bar" onpointerdown={(e) => drag(ref, r.p, e)} role="presentation"><span style:width={`${unitFromParam(r.p, v) * 100}%`} style:background={ENCODER_COLORS[r.k]}></span></span>
              <b class="v">{formatParam(r.p, v)}</b>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  {/each}
  {#if !t.instrument}<p class="none">{t.name} has no instrument. Pick one in the browser, or LOAD one by address.</p>{/if}
</div>

<style>
  .preset { display: flex; align-items: center; gap: 4px; padding: 2px 8px 3px 26px; }
  .pl { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .pn { flex: 1; min-width: 0; text-align: left; height: 18px; padding: 0 6px; border: 1px solid var(--line); border-radius: 2px; background: var(--card); color: var(--text); font: 700 10px var(--mono); overflow: hidden; white-space: nowrap; }
  .ps { width: 18px; height: 18px; border: 0; border-radius: 2px; background: #1C1C22; color: var(--soft); font-size: 8px; }
  .pmenu { margin: 0 8px 4px 26px; border: 1px solid var(--line2); border-radius: 3px; background: var(--panel); padding: 6px; display: flex; flex-direction: column; gap: 1px; }
  .ph { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); padding-bottom: 3px; }
  .pi { display: flex; align-items: center; gap: 6px; height: 20px; border: 0; background: none; color: var(--text); font: 700 10.5px var(--mono); text-align: left; padding: 0 2px; }
  .pi .dot { width: 6px; height: 6px; border-radius: 50%; }
  .pi.on { color: #FF6B1A; }
  .pi.on .dot { background: #FF6B1A; }
  .yours { margin-left: auto; color: var(--muted); font-weight: 400; }
  .pacts { display: flex; gap: 2px; border-top: 1px solid var(--line); padding-top: 5px; margin-top: 3px; }
  .pacts button { height: 18px; padding: 0 5px; border: 1px solid var(--line); border-radius: 2px; background: var(--card); color: var(--soft); font: 700 9px var(--mono); white-space: nowrap; }
  .pacts button:disabled { opacity: 0.4; }
  .pacts input { flex: 1; min-width: 0; height: 18px; border: 1px solid var(--line); border-radius: 2px; background: var(--ground); color: var(--text); font: 10px var(--mono); padding: 0 4px; text-transform: uppercase; }
  .sfix { flex-shrink: 0; padding-bottom: 2px; background: #050507; }
  .params { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; background: #050507; font-family: var(--mono); font-size: 11.5px; padding-bottom: 8px; }
  .mh { height: 24px; flex-shrink: 0; display: flex; align-items: center; gap: 6px; padding: 0 8px; margin-top: 6px; border-top: 1px solid #1C1C22; border-bottom: 1px solid #1C1C22; }
  .mh.sel { background: var(--panel); }
  .byp { width: 9px; height: 9px; border-radius: 50%; border: 0; padding: 0; background: var(--green); flex-shrink: 0; }
  .byp.off { background: transparent; box-shadow: inset 0 0 0 1.5px var(--muted); }
  .mn { border: 0; background: none; padding: 0; font: 800 10px var(--mono); letter-spacing: 0.12em; }
  .kind { font-size: 9px; color: var(--muted); }
  .pages { flex: 1 1 auto; min-width: 0; display: flex; }
  .pages button { white-space: nowrap; }
  .pages button { border: 0; border-radius: 2px; padding: 1px 4px; background: #1C1C22; color: var(--muted); font: 800 8.5px var(--mono); }
  .pages button.on { background: var(--text); color: var(--ground); }
  .x { flex-shrink: 0; border: 0; background: none; color: var(--muted); font-size: 14px; padding: 0 2px; }
  .rows { padding: 3px 8px; display: flex; flex-direction: column; gap: 1px; }
  .rows.bypassed { opacity: 0.4; }
  .row { display: grid; grid-template-columns: 12px 64px 1fr 58px; align-items: center; gap: 6px; height: 19px; padding: 0 2px; }
  .row.live { background: #121218; }
  .row.cur { box-shadow: inset 2px 0 0 var(--orange); }
  .k { font-size: 9px; }
  .pg { margin: 4px 0 1px 20px; font-size: 8.5px; letter-spacing: 0.12em; color: #5A5A66; }
  .pg.on { color: var(--orange); }
  .n { color: var(--muted); white-space: nowrap; overflow: hidden; }
  .live .n { color: var(--text); }
  .bar { height: 5px; background: #1C1C22; position: relative; cursor: ew-resize; touch-action: none; }
  .bar span { position: absolute; left: 0; top: 0; bottom: 0; }
  .v { text-align: right; white-space: nowrap; overflow: hidden; }
  .stopped { padding: 6px 8px; color: var(--pink); font-size: 11px; }
  .stopped button { border: 0; border-radius: 2px; background: var(--pink); color: var(--ground); font: 800 10px var(--mono); padding: 2px 6px; }
  .wait { padding: 6px 8px; color: var(--blue); }
  .none { padding: 8px; color: var(--muted); font-size: 11px; }
</style>
