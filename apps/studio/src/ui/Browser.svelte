<script lang="ts">
  import { liveControl } from './live-control.ts';
  import { BUNDLED_DEVICES } from '../generated/devices.ts';
  import { BUILTIN_PRESETS, type LoadedModule, type Store } from '../state.svelte.ts';
  import { dragGesture, dragJustEnded, dropEl, openMenu, SEP } from './gesture.ts';
  import { moduleTarget } from './menus.ts';
  import { carriesFiles, dropFiles, importFiles, pickSample } from './audio-ui.ts';
  import { mb, type SampleInfo } from '../samples.ts';
  import { kindState, sampleGlyph } from './nostr-state.ts';
  import type { ItemState } from '../nostr/states.ts';
  import StateGlyph from './StateGlyph.svelte';
  import { moduleLoadHint, modulePlacement } from '../playback-telemetry.ts';

  import { applyPreset, listPresets, presetNames, preview, search, type Hit } from '../presets.ts';

  let { store }: { store: Store } = $props();
  let query = $state('');
  const catalogue = $derived([
    ...BUNDLED_DEVICES.map((d) => ({ kind: d.id, title: d.title.replace('fx-', ''), role: d.role })),
    ...store.loaded.map((m) => ({ kind: m.address, title: m.title, role: m.role })),
  ]);
  const hits = $derived(search(query, catalogue, (k) => presetNames(k, store.studio.helloOfKind(k)?.presets)));
  function play(h: Hit) {
    if (preview(store, h.kind, h.preset) === null) store.flash(`add ${h.title} to a track to preview it`);
  }
  function pick(h: Hit) {
    if (!h.preset) { const b = BUNDLED_DEVICES.find((d) => d.id === h.kind); const m = store.loaded.find((x) => x.address === h.kind); if (b) store.addDevice(b.id); else if (m) store.addLoaded(m); return; }
    const t = store.selectedTrack;
    const ref = [t.instrument, ...t.effects].find((d) => d?.kind === h.kind);
    if (!ref) { store.flash(`${t.name} has no ${h.title}: add it first`); return; }
    const hello = store.hello(ref);
    const specs = hello?.params ?? [];
    const p = listPresets(h.kind, specs, hello?.presets).find((x) => x.name === h.preset);
    if (p) applyPreset(store, ref, specs, p);
  }
  let address = $state('');
  let cur = $state(0);

  let hovered = $state<string | null>(null);
  let focused = $state<string | null>(null);
  let searchHovered = $state<string | null>(null);
  let searchFocused = $state<string | null>(null);
  const searchActive = $derived(searchHovered ?? searchFocused);
  const instrumentPlacement = $derived(modulePlacement(store, 'instrument'));
  const effectPlacement = $derived(modulePlacement(store, 'effect'));
  const placementOf = (role: 'instrument' | 'effect') => role === 'instrument' ? instrumentPlacement : effectPlacement;
  const hint = (kind: string, role: 'instrument' | 'effect', includeValue = true) => moduleLoadHint(store, kind, role, includeValue, placementOf(role));
  function title(name: string, role: 'instrument' | 'effect', detail: string) {
    const placement = placementOf(role);
    if (placement.frozen) return `Unfreeze ${placement.target} before adding ${name}`;
    const action = placement.replacement
      ? role === 'instrument' ? `Replace ${placement.target}'s instrument with ${name}` : `Replace the last effect on ${placement.target} with ${name}`
      : `Add ${name} to ${placement.target}`;
    return `${action} · ${detail}`;
  }
  const glyph = (s: string) => s.replace(/^(fx|op1)-/, '').replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase();
  type Row = { key: string; name: string; g: string; color: string; tag: string; ns: ItemState | null; add: () => void; role: 'instrument' | 'effect' };
  const rows = $derived.by(() => {
    const mk = (role: 'instrument' | 'effect'): Row[] => [
      ...BUNDLED_DEVICES.filter((d) => d.role === role).map((d) => ({
        key: d.id, name: d.title.replace('fx-', ''), g: glyph(d.id), color: role === 'effect' ? '#1FD18A' : d.id === 'drums' ? '#FF6B1A' : '#3D7BFF',
        tag: d.id === 'drums' ? 'voices' : '', ns: 'built-in' as ItemState, add: () => store.addDevice(d.id), role,
      })),
      ...store.loaded.filter((m) => m.role === role).map((m: LoadedModule) => ({
        key: m.address, name: m.title, g: glyph(m.title), color: m.color ?? (role === 'effect' ? '#1FD18A' : '#3D7BFF'), tag: '', ns: m.local ? kindState(m.address) : 'from-others', add: () => store.addLoaded(m), role,
      })),
    ];
    return { inst: mk('instrument'), fx: mk('effect') };
  });
  const flat = $derived([...rows.inst, ...rows.fx]);
  const activeKey = $derived(hovered ?? focused ?? (store.focus === 'left' ? flat[cur]?.key : null));
  const activeRow = $derived(flat.find(row => row.key === activeKey));
  const activeHint = $derived(activeRow ? hint(activeRow.key, activeRow.role) : null);
  const detail = (row: Row) => row.key === activeKey && activeHint ? activeHint.detail : hint(row.key, row.role, false).detail;
  const searchKey = (hit: Hit) => hit.kind + (hit.preset ?? '');
  const activeHit = $derived(hits.find(hit => searchKey(hit) === searchActive && !hit.preset));
  const activeSearchHint = $derived(activeHit ? hint(activeHit.kind, activeHit.role) : null);

  $effect(() => {
    store.keyHandlers.left = (e) => {
      if (e.key === 'ArrowDown') { hovered = focused = null; cur = (cur + 1) % flat.length; return true; }
      if (e.key === 'ArrowUp') { hovered = focused = null; cur = (cur - 1 + flat.length) % flat.length; return true; }
      if (e.key === 'Enter') { flat[cur]?.add(); return true; }
      return false;
    };
    return () => { delete store.keyHandlers.left; };
  });

  /** Drag a module from the list onto a track header or between chain cards. */
  function rowDrag(e: PointerEvent, d: Row) {
    dragGesture(store, e, {
      copyable: false,
      ghost: { label: `${d.g} ${d.name}`, color: d.color },
      resolve: (el, x, y) => moduleTarget(store, el, x, y, d.role, (to) => store.addModuleAt(d.key, to)),
    });
  }
  function rowMenu(e: MouseEvent, d: Row) {
    const t = store.selectedTrack;
    const free = store.project.tracks.findIndex((x, i) => i !== store.track && !x.instrument && x.effects.length === 0);
    openMenu(store, e, `module · ${d.name}`, [
      { label: d.role === 'instrument' && t.instrument ? `Replace ${t.name}'s instrument` : `Add to ${t.name}`, hint: 'click', run: () => d.add() },
      { label: free >= 0 ? `Add to an empty track (${free + 1})` : 'Add to an empty track', run: free >= 0 ? () => store.addModuleAt(d.key, { track: free, slot: 0 }) : undefined },
    ]);
  }

  // ---------------------------------------------------------------- SAMPLES
  let fileOver = $state(false);
  const usedBy = (id: string) => store.project.tracks.flatMap((t) => t.slots).filter((c) => c?.audio?.sample === id || c?.audio?.stretched?.sample === id).length;
  const secs = (s: number) => (s < 10 ? `${s.toFixed(1)}s` : s < 600 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m`);
  const usePct = $derived(Math.min(100, (store.sampleUsage.used / store.sampleUsage.budget) * 100));
  function sampleDrag(e: PointerEvent, x: SampleInfo) {
    dragGesture(store, e, {
      copyable: false,
      ghost: { label: `∿ ${x.name}`, color: 'var(--text)' },
      resolve: (el) => {
        const c = dropEl(el, 'drop-cell');
        if (!c) return null;
        const [ti, ri] = c.dataset.dropCell!.split(':').map(Number) as [number, number];
        const t = store.project.tracks[ti]!;
        return { rect: c.getBoundingClientRect(), label: `${t.name} · slot ${ri + 1}`, verb: () => (t.slots[ri] ? 'REPLACE' : 'CLIP'), apply: () => void store.placeSample(x.id, ti, ri) };
      },
    });
  }
  function sampleMenu(e: MouseEvent, x: SampleInfo) {
    const n = usedBy(x.id);
    openMenu(store, e, `sample · ${x.name}`, [
      { label: `Put in ${store.selectedTrack.name} · slot ${store.scene + 1}`, run: () => void store.placeSample(x.id) },
      { label: 'Import sample…', hint: '⌘I', run: () => pickSample() },
      SEP,
      { label: n ? `Delete (used by ${n} clip${n > 1 ? 's' : ''})` : 'Delete', danger: true, run: () => void store.deleteSample(x.id) },
    ]);
  }
  function samplesDrop(e: DragEvent) {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    fileOver = false;
    void dropFiles(store, e.dataTransfer?.files, (files) => importFiles(store, files));
  }

  async function load() {
    if (await store.loadAddress(address)) address = '';
  }
</script>

<div class="br" class:fileover={fileOver} data-drop-samples role="region" aria-label="Browser"
  ondragover={(e) => { if (carriesFiles(e)) { e.preventDefault(); e.stopPropagation(); fileOver = true; } }} ondragleave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) fileOver = false; }} ondrop={samplesDrop}>
  <div class="search">
    <input type="search" bind:value={query} placeholder="search" aria-label="Search modules and presets" onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Escape') query = ''; }} />
    {#if query.trim()}
      <div class="hits" role="listbox" aria-label="Search results">
        {#each hits as h (h.kind + (h.preset ?? ''))}
          <div class="hit" role="option" aria-selected="false">
            <button class="pv" {...liveControl(store, 'Preview a short phrase on a track with this module, starting with the selected track. The song stays unchanged.')} aria-label={`Preview ${h.title}${h.preset ? ` ${h.preset}` : ''}`} onclick={() => play(h)}>▶</button>
            <button class="hn" title={h.preset ? `Apply ${h.preset} to ${h.title} on the selected track` : title(h.title, h.role, searchActive === searchKey(h) && activeSearchHint ? activeSearchHint.detail : hint(h.kind, h.role, false).detail)} onpointerenter={() => searchHovered = searchKey(h)} onpointerleave={() => searchHovered = null} onfocus={() => searchFocused = searchKey(h)} onblur={() => searchFocused = null} onclick={() => pick(h)}>
              <span class="g2" style:color={h.role === 'effect' ? '#1FD18A' : '#3D7BFF'}>{glyph(h.kind)}</span>{h.title}{#if h.preset}<span class="arrow">›</span>{h.preset}{/if}
            </button>
            <span class="ht">{h.preset ? 'preset' : searchActive === searchKey(h) && activeSearchHint ? activeSearchHint.tag : h.role}</span>
          </div>
        {:else}
          <div class="nohit">nothing matches</div>
        {/each}
      </div>
    {/if}
  </div>
  {#snippet group(name: string, list: Row[], offset: number)}
    <div class="label h">{name}</div>
    {#each list as d, i (d.key)}
      <button class="row" class:cur={store.focus === 'left' && cur === offset + i} title={title(d.name, d.role, detail(d))} data-menu onpointerenter={() => hovered = d.key} onpointerleave={() => hovered = null} onfocus={() => focused = d.key} onblur={() => focused = null} onpointerdown={(e) => rowDrag(e, d)} oncontextmenu={(e) => rowMenu(e, d)} onclick={() => { if (dragJustEnded()) return; cur = offset + i; d.add(); }}>
        <span class="g" style:background={d.color}>{d.g}</span><span class="n">{d.name}</span><span class="tag" aria-hidden="true">{d.key === activeKey && activeHint ? activeHint.tag : d.tag}</span>{#if d.ns}<StateGlyph state={d.ns} size={10} />{/if}
      </button>
    {/each}
  {/snippet}
  {@render group('INSTRUMENTS', rows.inst, 0)}
  {@render group('EFFECTS', rows.fx, rows.inst.length)}

  <div class="label h">LAYOUTS</div>
  {#each BUILTIN_PRESETS as p, i (p)}
    <button class="lay" class:on={store.preset === p} onclick={() => store.usePreset(p)}><span class="k">⇧{i + 1}</span>{p}</button>
  {/each}
  {#each Object.keys(store.userPresets) as p (p)}
    <button class="lay" class:on={store.preset === p} onclick={() => store.usePreset(p)}><span class="k"></span>{p}</button>
  {/each}

  <div class="load">
    <div class="samples" data-samples>
      <div class="sh"><span class="label">SAMPLES</span><span class="cnt">{store.samples.length}</span></div>
      <div class="slist">
        {#each store.samples as x (x.id)}
          <button class="srow" data-sample={x.id} data-menu title={`${x.name} · drag onto a GROOVE cell · right-click for more`} onpointerdown={(e) => sampleDrag(e, x)} oncontextmenu={(e) => sampleMenu(e, x)}>
            <span class="sg">∿</span><span class="n">{x.name.replace(/\.[a-z0-9]{1,5}$/i, '')}</span><span class="tag">{secs(x.seconds)}</span>{#if sampleGlyph(x.id)}<StateGlyph state={sampleGlyph(x.id)!} size={10} />{/if}
          </button>
        {:else}
          <div class="none">{fileOver ? 'drop to import' : 'drop audio here or ⌘I'}</div>
        {/each}
      </div>
      <div class="use" title={`${mb(store.sampleUsage.used)} of ${mb(store.sampleUsage.budget)}`}><i style:width={`${usePct}%`}></i></div>
      <div class="ut" data-sample-usage>{Math.round(store.sampleUsage.used / 1048576)} MB OF {Math.round(store.sampleUsage.budget / 1048576)} MB · 10 MIN MAX</div>
    </div>
    {#if store.load}
      <div class="res" class:ok={store.load.phase === 'ok'} class:fail={store.load.phase === 'fail'} role="status">
        <span class="rg">{store.load.phase === 'checking' ? '···' : store.load.phase === 'fail' ? '!' : store.load.role === 'effect' ? 'FX' : 'INS'}</span>
        <span class="rt"><b>{store.load.msg}</b><span>{store.load.sub}</span></span>
        {#if store.load.phase !== 'checking'}<button class="x" aria-label="Dismiss" onclick={() => (store.load = null)}>×</button>{/if}
      </div>
    {/if}
    <div class="field">
      <input aria-label="Module address" placeholder="paste address" bind:value={address}
        onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') void load(); }} />
      <button disabled={!address.trim() || store.load?.phase === 'checking'} onclick={load}>LOAD</button>
    </div>
  </div>
</div>

<style>
  .search { position: relative; padding: 4px 6px 2px; }
  .search input { width: 100%; box-sizing: border-box; height: 22px; border: 1px solid var(--line2); border-radius: 2px; background: var(--ground); color: var(--text); font: 11px var(--mono); padding: 0 6px; }
  .hits { position: absolute; z-index: 30; left: 6px; top: 28px; width: 250px; background: var(--panel); border: 1px solid var(--line2); border-radius: 3px; padding: 3px; display: flex; flex-direction: column; max-height: 360px; overflow: auto; }
  .hit { display: flex; align-items: center; gap: 4px; height: 22px; }
  .pv { width: 18px; height: 18px; border: 0; background: none; color: var(--text); font-size: 9px; flex-shrink: 0; }
  .pv:hover { color: #1FD18A; }
  .hn { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; border: 0; background: none; color: var(--text); font: 700 11px var(--mono); text-align: left; white-space: nowrap; overflow: hidden; padding: 0; }
  .g2 { font-size: 10px; width: 16px; }
  .arrow { color: var(--muted); }
  .ht { flex: 0 0 64px; text-align: right; font: 10px var(--mono); color: var(--muted); padding-right: 4px; }
  .nohit { font: 10px var(--mono); color: var(--muted); padding: 4px; }

  .br { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--panel); overflow: auto; font-family: var(--mono); font-size: 11px; }
  .h { padding: 7px 8px 2px; font-size: 9px; }
  .row { height: 22px; flex-shrink: 0; display: flex; align-items: center; gap: 7px; padding: 0 8px; border: 0; background: transparent; text-align: left; font: 600 11px var(--mono); }
  .row:hover { background: var(--card); }
  .row.cur { background: #1C1C22; box-shadow: inset 2px 0 0 var(--orange); }
  .g { width: 14px; height: 14px; border-radius: 2px; color: var(--ground); font-size: 8px; font-weight: 800; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .n { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tag { flex: 0 0 64px; text-align: right; font-size: 9px; color: var(--muted); }
  .lay { height: 20px; flex-shrink: 0; display: flex; align-items: center; gap: 7px; padding: 0 8px; border: 0; background: transparent; color: var(--muted); text-align: left; font: 600 11px var(--mono); }
  .lay.on { color: var(--text); }
  .lay .k { width: 16px; font-size: 9px; color: var(--muted); }
  .br.fileover { box-shadow: inset 0 0 0 2px var(--orange); }
  .samples { display: flex; flex-direction: column; gap: 2px; margin: -8px -8px 0; padding: 6px 0 2px; border-bottom: 1px solid var(--line); }
  .sh { display: flex; justify-content: space-between; padding: 0 8px; }
  .sh .label { font-size: 9px; }
  .cnt { font-size: 9px; color: var(--muted); }
  .slist { max-height: 110px; overflow: auto; display: flex; flex-direction: column; }
  .srow { height: 20px; flex-shrink: 0; display: flex; align-items: center; gap: 6px; padding: 0 8px; border: 0; background: transparent; text-align: left; font: 600 11px var(--mono); cursor: grab; }
  .srow:hover { background: var(--card); }
  .sg { color: var(--muted); width: 10px; flex-shrink: 0; }
  .none { padding: 2px 8px; color: var(--muted); font-size: 10px; }
  .use { height: 4px; margin: 4px 8px 0; background: var(--line2); border-radius: 1px; overflow: hidden; }
  .use i { display: block; height: 100%; background: var(--green); }
  .ut { padding: 2px 8px 4px; font-size: 9px; color: var(--muted); letter-spacing: 0.02em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .load { margin-top: auto; position: sticky; bottom: 0; background: var(--panel); padding: 8px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 6px; }
  .field { display: flex; gap: 3px; }
  input { flex: 1; min-width: 0; height: 22px; box-sizing: border-box; background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; color: var(--text); font: 11px var(--mono); padding: 0 6px; }
  .field button { border: 0; border-radius: 3px; background: var(--text); color: var(--ground); padding: 0 8px; font: 800 10px var(--mono); }
  .field button:disabled { background: #4A4A55; }
  .res { display: grid; grid-template-columns: 22px 1fr auto; gap: 6px; align-items: center; padding: 5px; border-radius: 3px; background: #101826; }
  .res.ok { background: #0F2318; }
  .res.fail { background: #2A2408; }
  .rg { width: 22px; height: 22px; border-radius: 3px; background: var(--blue); color: var(--ground); font-size: 9px; font-weight: 800; display: flex; align-items: center; justify-content: center; }
  .ok .rg { background: var(--green); }
  .fail .rg { background: var(--yellow); }
  .rt { display: flex; flex-direction: column; gap: 1px; min-width: 0; font-size: 10px; color: var(--muted); }
  .rt b { font-size: 11px; color: var(--text); }
  .ok .rt b { color: var(--green); }
  .fail .rt b { color: var(--yellow); }
  .x { border: 0; background: none; color: var(--muted); font-size: 14px; }
</style>
