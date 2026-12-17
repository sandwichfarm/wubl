<script lang="ts">
  import { chainCapacity, type DeviceRef } from '@wubl/engine';
  import { say, type PaneId, type Store } from '../state.svelte.ts';
  import Encoder from './Encoder.svelte';
  import { ENCODER_COLORS, ENCODER_KEYS } from './keys.ts';
  import SurfaceSlot from './SurfaceSlot.svelte';
  import { dragGesture, dragJustEnded, openMenu, primary } from './gesture.ts';
  import { moduleMenu, moduleTarget } from './menus.ts';
  import StateGlyph from './StateGlyph.svelte';
  import { kindState } from './nostr-state.ts';

  /** The chain as encoder cards: the OP-1 view of the same parameters the sidebar lists. */
  let { store, pane }: { store: Store; pane: PaneId } = $props();
  const t = $derived(store.chainView());
  const chain = $derived<(DeviceRef | null)[]>([t.instrument, ...t.effects]);
  /** Buses and groups take effects only: they show a drop card for the next free slot. */
  const fxOnly = $derived(t.bus || !!store.project.tracks[t.index]?.group);
  const cap = $derived(chainCapacity(t.index));
  const frozen = $derived(!t.bus && !!store.project.tracks[t.index]?.frozen);
  const STATUS: Record<string, string> = { loading: '#3D7BFF', streaming: '#1FD18A', starved: '#FFD21F', stopped: '#FF3DA8' };

  /** Drag a card by its title bar: reorder effects, or carry it to another track's header or chain (⌥ copies). */
  function cardDrag(e: PointerEvent, slot: number, ref: DeviceRef) {
    if ((e.target as HTMLElement).closest('button')) return;
    if (frozen && store.frozenGuard(t.index)) return;
    const track = store.chain;
    const from = { track, slot };
    dragGesture(store, e, {
      ghost: { label: store.hello(ref)?.name ?? ref.kind, color: slot === 0 ? t.color : 'var(--green)' },
      resolve: (el, x, y) => moduleTarget(store, el, x, y, slot === 0 ? 'instrument' : 'effect', (to, copy) => store.dropModule(from, to, copy), from),
      onstart: () => store.selectModule(slot),
    });
  }

  /** Drag a slot's MIX up or down (⇧ fine): one drag is one undo step. Double-click: 100% wet. */
  function mixDrag(e: PointerEvent, ref: DeviceRef) {
    if (!primary(e)) return;
    e.stopPropagation();
    if (frozen && store.frozenGuard(t.index)) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let y = e.clientY;
    let m = ref.mix ?? 1;
    el.onpointermove = (ev) => {
      if (!ev.buttons) return;
      m = Math.min(1, Math.max(0, m + (y - ev.clientY) / (ev.shiftKey ? 800 : 200)));
      y = ev.clientY;
      store.setSlot(ref.id, { mix: Math.round(m * 100) / 100 }, `mix:${ref.id}`);
    };
    el.onpointerup = () => { el.onpointermove = null; };
  }
  const MODES = [['ST', null, 'Stereo: the effect processes both channels'], ['M', 'mid', 'Mid only: the effect processes L+R; the side passes'], ['S', 'side', 'Side only: the effect processes L−R; the mid passes']] as const;

  $effect(() => {
    store.keyHandlers[pane] = (e) => {
      const n = chain.filter(Boolean).length;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { store.selectModule((store.deviceSlot + (e.key === 'ArrowRight' ? 1 : -1) + n) % Math.max(1, n)); return true; }
      return false;
    };
    return () => { delete store.keyHandlers[pane]; };
  });
</script>

<section class="chain" aria-label="Module chain">
  {#if frozen}<div class="frz" title="Unfreeze the track to change its modules">❄ FROZEN</div>{/if}
  {#each chain as ref, slot (ref?.id ?? `empty-${slot}`)}
    {#if ref}
      {@const info = store.info(ref)}
      {@const hello = info?.hello}
      {@const selected = store.deviceSlot === slot}
      {@const page = selected ? store.page : 0}
      {@const ui = !!hello?.surface && store.cardSurface.includes(ref.id)}
      {@const win = store.windows.some((w) => w.id === ref.id)}
      <div class="card" class:sel={selected} class:ui class:bypass={ref.bypass} class:frozen style:--c={slot === 0 ? t.color : 'var(--line2)'}
        role="button" tabindex="-1" data-drop-chain="{t.index}:{slot}" data-menu
        oncontextmenu={(e) => { store.selectModule(slot); if (frozen && store.frozenGuard(t.index)) { e.preventDefault(); return; } openMenu(store, e, `module · ${hello?.name ?? ref.kind}`, moduleMenu(store, t.index, slot, ref)); }}
        onclick={() => { if (!dragJustEnded()) store.selectModule(slot); }} onkeydown={() => {}}>
        <div class="top" role="presentation" title="Drag to move · ⌥-drag to copy · right-click for more" onpointerdown={(e) => cardDrag(e, slot, ref)}>
          <button class="dot" style:background={ref.bypass ? 'transparent' : STATUS[info?.status ?? 'loading']} title={ref.bypass ? 'Bypassed' : say(info?.error ?? info?.status ?? 'loading')} aria-label="Bypass" onclick={(e) => { e.stopPropagation(); store.toggleBypass(ref.id); }}></button>
          <span class="dname">{hello?.name ?? ref.kind.slice(0, 12)}</span>
          {#if kindState(ref.kind)}<StateGlyph state={kindState(ref.kind)!} size={10} />{/if}
          {#if info?.note}<i class="copy" data-from-copy title={say(info.note)}>COPY</i>{/if}
          {#if slot === 0 && hello?.sidechain}
            {@const sc = store.sidechainOf(store.track)}
            <span class="sc" class:off={!sc} data-card-sc={sc ? (sc.kind === 'live' ? 'live' : sc.track) : 'none'}
              style:--sc={sc?.kind === 'track' ? store.project.tracks[sc.track]?.color : 'var(--muted)'}
              title={sc ? `Sidechain from ${sc.kind === 'live' ? 'the live input' : `track ${sc.track + 1}`} (pick in the inspector)` : 'No sidechain: pick a source in the inspector'}>SC ← {sc ? (sc.kind === 'live' ? 'LIVE' : sc.track + 1) : '—'}</span>
          {/if}
          <span class="pages">
            {#each hello?.pages ?? [] as pg, i (pg.name)}
              <button class:on={page === i} onclick={(e) => { e.stopPropagation(); store.selectModule(slot); store.page = i; }}>{pg.name}</button>
            {/each}
          </span>
          {#if hello?.latency}<span class="lat" data-card-lat={ref.id} title={`It delays its output ${hello.latency} frames: the studio delays the rest of the mix to match`}>LAT {(hello.latency / 48).toFixed(1)} ms</span>{/if}
          {#if slot > 0}
            <span class="blend" class:off={frozen} data-card-blend={ref.id}>
              <button class="mix" class:on={ref.mix !== undefined} data-card-mix={ref.id} title="Dry/wet: drag up or down · ⇧ fine · double-click: 100% wet" aria-label={`Mix ${Math.round((ref.mix ?? 1) * 100)}%`}
                onpointerdown={(e) => mixDrag(e, ref)} onclick={(e) => e.stopPropagation()} ondblclick={(e) => { e.stopPropagation(); store.setSlot(ref.id, { mix: 1 }); }}>MIX <b>{Math.round((ref.mix ?? 1) * 100)}%</b></button>
              {#each MODES as [l, v, tip] (l)}
                <button class="mode" class:on={(ref.ms ?? null) === v} data-card-ms={`${ref.id}:${v ?? 'stereo'}`} title={tip} aria-pressed={(ref.ms ?? null) === v}
                  onclick={(e) => { e.stopPropagation(); if (frozen && store.frozenGuard(t.index)) return; store.setSlot(ref.id, { ms: v }); }}>{l}</button>
              {/each}
            </span>
          {/if}
          {#if hello?.surface}
            <button class="tool" class:on={ui} title={ui ? 'Show its encoders' : 'Show its own interface here'} aria-label="Interface in card" data-card-ui={ref.id}
              onclick={(e) => { e.stopPropagation(); store.toggleCardSurface(ref.id); }}>UI</button>
            <button class="tool" class:on={win} title={win ? 'Close its window' : 'Open its own interface in a window'} aria-label="Interface window" data-card-win={ref.id}
              onclick={(e) => { e.stopPropagation(); store.toggleWindow(ref.id); }}>⧉</button>
          {/if}
        </div>
        {#if info?.status === 'stopped'}
          <div class="stopped"><span>Stopped: {say(info.error ?? '')}</span><button onclick={(e) => { e.stopPropagation(); void store.studio.reload(ref.id); }}>RELOAD</button></div>
        {:else if hello && ui}
          <div class="ui-slot"><SurfaceSlot {store} id={ref.id} pri={4} bare /></div>
        {:else if hello}
          <div class="encs">
            {#each hello.pages[page]?.params ?? [] as pid, k (pid)}
              {@const spec = hello.params.find((p) => p.id === pid)}
              {#if spec}
                <Encoder {spec} value={store.paramValue(ref, spec)} color={ENCODER_COLORS[k]!} keyName={selected ? ENCODER_KEYS[k]!.toUpperCase() : ''} size={46}
                  onchange={(v) => store.setParam(ref.id, spec.id, v)} />
              {/if}
            {/each}
          </div>
        {:else}
          <div class="loading">handshaking…</div>
        {/if}
      </div>
    {/if}
  {/each}
  {#if fxOnly}
    {#if t.effects.length < cap}
      {@const slot = t.effects.length + 1}
      <div class="card free" data-drop-chain="{t.index}:{slot}" data-bus-slot={slot} style:--c={t.color}>
        <span>Drop an effect for {t.name}</span><span class="label">slot {slot} / {cap} · effects only</span>
      </div>
    {/if}
  {:else if !t.instrument}<div class="empty">Pick an instrument in the browser to play {t.name}.</div>{/if}
</section>

<style>
  .chain { flex: 1; min-height: 0; display: flex; gap: 4px; padding: 6px; overflow: auto; font-family: var(--mono); }
  .card { flex: 1; min-width: 0; max-width: 460px; display: flex; flex-direction: column; background: var(--card); border: 1px solid var(--line2); border-radius: 3px; cursor: pointer; }
  .card:first-child { border-color: var(--c); }
  .card.sel { box-shadow: inset 0 0 0 1px var(--text); }
  .card.bypass { opacity: 0.5; }
  .card.frozen { opacity: 0.4; filter: grayscale(1); }
  .frz { align-self: flex-start; flex-shrink: 0; padding: 2px 6px; border-radius: 2px; background: var(--blue); color: var(--ground); font: 800 9px var(--mono); letter-spacing: 0.12em; }
  .top { cursor: grab; touch-action: none; height: 22px; display: flex; align-items: center; gap: 6px; padding: 0 6px; border-bottom: 1px solid var(--line); }
  .dot { width: 10px; height: 10px; border-radius: 50%; border: 1.5px solid var(--muted); padding: 0; }
  .dname { font-family: var(--sans); font-weight: 700; font-size: 12px; flex-shrink: 0; }
  /* Many pages scroll sideways; the UI and ⧉ buttons after them always stay visible. */
  .pages { margin-left: auto; display: flex; gap: 2px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
  .pages::-webkit-scrollbar { display: none; }
  .pages button { flex-shrink: 0; }
  .pages button { border: 0; border-radius: 2px; padding: 1px 5px; background: #1C1C22; color: var(--muted); font: 700 9px var(--mono); }
  .pages button.on { background: var(--text); color: var(--ground); }
  .card.ui { flex: 2 1 0; max-width: none; }
  .ui-slot { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 3px; }
  .ui-slot > :global(.slot) { flex: 1; height: auto !important; }
  .tool { flex-shrink: 0; border: 0; border-radius: 2px; padding: 1px 5px; background: #1C1C22; color: var(--muted); font: 700 9px var(--mono); }
  .tool.on { background: var(--text); color: var(--ground); }
  .blend { flex-shrink: 0; display: flex; gap: 1px; align-items: center; }
  .blend.off { opacity: 0.5; }
  .blend button { border: 0; padding: 1px 4px; background: #1C1C22; color: var(--muted); font: 700 9px var(--mono); }
  .blend .mix { border-radius: 2px 0 0 2px; cursor: ns-resize; touch-action: none; margin-right: 1px; }
  .blend .mix b { color: var(--text); }
  .blend .mix.on { color: var(--yellow); }
  .blend .mix.on b { color: var(--yellow); }
  .blend .mode:last-child { border-radius: 0 2px 2px 0; }
  .blend .mode.on { background: var(--text); color: var(--ground); }
  .lat { flex-shrink: 0; font: 800 9px var(--mono); color: var(--yellow); white-space: nowrap; }
  .sc { flex-shrink: 0; border: 1px solid var(--sc); border-radius: 2px; padding: 0 4px; color: var(--sc); font: 700 9px var(--mono); white-space: nowrap; }
  .sc.off { opacity: 0.6; }
  .encs { flex: 1; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); align-items: center; padding: 4px; }
  .copy { flex: none; padding: 0 3px; border: 1px solid var(--line2); border-radius: 2px; font: 800 9px var(--mono); font-style: normal; color: var(--yellow); }
  .stopped { padding: 6px; display: flex; flex-direction: column; gap: 4px; color: var(--pink); font-size: 11px; }
  .stopped button { align-self: flex-start; border: 0; border-radius: 2px; padding: 2px 6px; background: var(--pink); color: var(--ground); font: 800 10px var(--mono); }
  .loading { padding: 6px; color: var(--blue); font-size: 11px; }
  .card.free { cursor: default; border: 1px dashed var(--c); background: transparent; align-items: center; justify-content: center; gap: 6px; color: var(--c); font: 700 12px var(--sans); }
  .card.free:first-child { border-color: var(--c); }
  .empty { align-self: center; color: var(--muted); font-size: 12px; padding: 0 12px; }
</style>
