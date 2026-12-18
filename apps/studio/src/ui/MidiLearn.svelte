<script lang="ts">
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { midiMap, parseTarget, sourceLabel, targetAttr, targetLabel, type MidiTarget } from '../midi-map.ts';
  import { midiUi, openPush, setMidiLearn } from './midi-ui.svelte.ts';

  let { store }: { store: Store } = $props();

  // Re-read the map whenever it changes (midiUi.rev ticks).
  const view = $derived.by(() => {
    void midiUi.rev; void store.project; void store.devices;
    return {
      rows: midiMap.mappings.map((m, i) => ({ i, src: sourceLabel(m), dst: targetLabel(store, m.target) })),
      armed: midiMap.armed ? targetLabel(store, midiMap.armed) : null,
      armedAttr: midiMap.armed ? targetAttr(midiMap.armed) : null,
      last: midiMap.last,
    };
  });

  let left = $state(400);
  $effect(() => {
    const chip = document.querySelector('[data-midi-chip]') as HTMLElement | null;
    let x = chip ? Math.max(8, Math.min(innerWidth - 560, chip.getBoundingClientRect().left - 8)) : 400;
    // Keep the scene launchers and the sidebar's params clickable: sit left of whichever comes first.
    const scene = document.querySelector('[data-drop-scene]')?.getBoundingClientRect();
    const params = document.querySelector('.params')?.getBoundingClientRect();
    const edge = Math.min(scene && scene.width ? scene.left : innerWidth, params && params.width ? params.left : innerWidth);
    if (x + 548 > edge) x = Math.max(8, edge - 548);
    left = x;
    untrack(() => midiMap.setLearning(true));
    return () => { midiMap.setLearning(false); };
  });

  /** A control the person can map, under the pointer. */
  function targetAt(el: EventTarget | null): { el: HTMLElement; t: MidiTarget } | null {
    if (!(el instanceof Element) || el.closest('.midilearn')) return null;
    const c = el.closest('[data-midi-target]') as HTMLElement | null;
    const t = c ? parseTarget(c.dataset.midiTarget ?? '') : null;
    if (c && t) return { el: c, t };
    const s = el.closest('[data-drop-scene]') as HTMLElement | null;
    if (s && /^\d+$/.test(s.dataset.dropScene ?? '')) return { el: s, t: { kind: 'scene', row: Number(s.dataset.dropScene) } };
    return null;
  }

  // While learning, a click on a control arms it instead of using it.
  $effect(() => {
    const down = (e: PointerEvent) => {
      const hit = targetAt(e.target);
      if (!hit || e.button !== 0) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      midiMap.arm(hit.t);
    };
    const swallow = (e: Event) => { if (targetAt(e.target)) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); } };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMidiLearn(false); } };
    addEventListener('pointerdown', down, true);
    addEventListener('click', swallow, true);
    addEventListener('dblclick', swallow, true);
    addEventListener('wheel', swallow, { capture: true, passive: false });
    addEventListener('keydown', key, true);
    return () => {
      removeEventListener('pointerdown', down, true);
      removeEventListener('click', swallow, true);
      removeEventListener('dblclick', swallow, true);
      removeEventListener('wheel', swallow, true);
      removeEventListener('keydown', key, true);
    };
  });

  // Mark the armed control on screen.
  $effect(() => {
    const attr = view.armedAttr;
    const t = attr ? parseTarget(attr) : null;
    const sel = !t ? null : t.kind === 'scene' ? `[data-drop-scene="${t.row}"]` : `[data-midi-target="${CSS.escape(attr!)}"]`;
    const els = sel ? [...document.querySelectorAll(sel)] : [];
    for (const el of els) el.setAttribute('data-midi-armed', '');
    return () => { for (const el of els) el.removeAttribute('data-midi-armed'); };
  });
</script>

<div class="midilearn" role="dialog" aria-label="MIDI learn" style:left={`${left}px`}>
  <div class="hd"><span>MIDI · LEARN</span><b class:on={!!view.armed}>● {view.armed ? 'LEARNING' : 'READY'}</b></div>
  <p class="hint">click a control, then move a knob or hit a pad</p>
  <div class="list">
    {#each view.rows as r (r.i)}
      <div class="m"><span class="src">{r.src}</span><span class="dst">{r.dst}</span><button class="x" aria-label={`Clear ${r.src}`} title="Clear this mapping" onclick={() => midiMap.clear(r.i)}>×</button></div>
    {/each}
    {#if view.armed}
      <div class="m wait"><span class="src">{view.last ? sourceLabel({ type: view.last.type === 'cc' ? 'cc' : 'note', number: view.last.number, channel: view.last.channel }) : 'CC / NOTE ?'}</span><span class="dst">waiting… {view.armed}</span><span class="x"></span></div>
    {:else if !view.rows.length}
      <p class="empty">No mappings yet. Pick a param, fader, scene or transport button.</p>
    {/if}
  </div>
  <div class="ft">
    <button disabled={!view.rows.length} onclick={() => midiMap.clear()}>CLEAR</button>
    <button class="done" onclick={() => setMidiLearn(false)}>DONE</button>
    <button class="push" data-push-open onclick={openPush}>PUSH 1 / 2 / 3 ↗</button>
    <span class="dev">{store.midiInputs ? `INPUTS: ${store.midiInputs}` : 'NO MIDI INPUT'}</span>
  </div>
</div>

<style>
  .midilearn { position: fixed; top: 40px; z-index: 60; width: 540px; background: var(--panel, #0F0F12); border: 1px solid #2A2A32; font-family: var(--mono); color: var(--text); padding: 12px 0 0; }
  .hd { display: flex; justify-content: space-between; padding: 0 16px; font-size: 11px; letter-spacing: 0.14em; color: var(--muted); }
  .hd b { font-weight: 700; color: var(--muted); }
  .hd b.on { color: var(--orange); }
  .hint { margin: 10px 16px 6px; font-size: 12px; color: var(--muted); }
  .list { max-height: 320px; overflow: auto; }
  .m { display: grid; grid-template-columns: 150px 1fr 22px; align-items: center; gap: 8px; padding: 0 10px 0 16px; height: 34px; font-size: 13px; }
  .m .dst { text-align: right; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .m.wait, .m.wait .dst { color: var(--orange); }
  .x { background: none; border: none; color: var(--muted); font: inherit; font-size: 14px; cursor: pointer; padding: 0; }
  .x:hover { color: var(--text); }
  .empty { margin: 4px 16px 10px; font-size: 12px; color: var(--muted); }
  .ft { display: flex; align-items: center; gap: 6px; margin-top: 8px; padding: 10px 16px; border-top: 1px solid #22222A; }
  .ft button { height: 26px; padding: 0 9px; font: inherit; font-size: 12px; letter-spacing: 0.08em; background: none; color: var(--text); border: 1px solid #2A2A32; cursor: pointer; }
  .ft button:disabled { color: #55555f; cursor: default; }
  .ft .done { background: var(--text); color: #0A0A0C; border-color: var(--text); font-weight: 700; }
  .ft .push { color: var(--orange); }
  .ft .push:hover { border-color: var(--orange); }
  .dev { margin-left: auto; font-size: 11px; letter-spacing: 0.08em; color: var(--muted); border: 1px solid #22222A; padding: 5px 9px; }
  :global([data-midi-armed]) { outline: 2px dashed var(--yellow, #FFD21F) !important; outline-offset: -2px; }
</style>
