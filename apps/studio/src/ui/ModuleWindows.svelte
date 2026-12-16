<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  import SurfaceSlot from './SurfaceSlot.svelte';
  import Reports from './Reports.svelte';
  import { openMenu, SEP } from './gesture.ts';
  import { firstPlacement } from '../windows.ts';

  /**
   * Module windows: a module's own interface floating over the studio, the way a plugin opens its window.
   * Drag the title bar to move, the corner to resize; × closes. Clicking a window brings it to the front.
   * A module that reports on performances (protocol 0.5) shows its latest report under its surface.
   */
  let { store }: { store: Store } = $props();
  const BAR = 24;

  function drag(id: string, e: PointerEvent, kind: 'move' | 'size') {
    if (e.button !== 0 || e.ctrlKey) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const w = store.windows.find((x) => x.id === id);
    const sz = store.hello(store.findDevice(id)?.ref ?? null)?.surface;
    if (!w || !sz) return;
    e.preventDefault();
    store.openWindow(id);
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX; const y0 = e.clientY;
    el.onpointermove = (ev) => {
      if (kind === 'move') {
        const x = Math.max(-sz.w * w.scale + 80, Math.min(innerWidth - 80, w.x + ev.clientX - x0));
        const y = Math.max(0, Math.min(innerHeight - BAR, w.y + ev.clientY - y0));
        store.moveWindow(id, { x, y });
      } else {
        const scale = Math.max(0.6, Math.min(3, Math.max((sz.w * w.scale + ev.clientX - x0) / sz.w, (sz.h * w.scale + ev.clientY - y0) / sz.h)));
        store.moveWindow(id, { scale: Math.round(scale * 100) / 100 });
      }
    };
    el.onpointerup = () => { el.onpointermove = null; };
  }
</script>

{#if !store.finder && !store.help}
  {#each store.windows as w, i (w.id)}
    {@const found = store.findDevice(w.id)}
    {@const hello = store.hello(found?.ref ?? null)}
    {#if found && hello?.surface}
      {@const t = store.project.tracks[found.track]}
      <div class="win" role="dialog" tabindex="-1" aria-label="{hello.name} window" data-window={w.id} style:left="{w.x}px" style:top="{w.y}px" style:z-index={30 + 2 * i} style:--c={hello.color ?? 'var(--line2)'}
        onpointerdown={() => { if (i !== store.windows.length - 1) store.openWindow(w.id); }}>
        <div class="bar" role="toolbar" tabindex="-1" data-menu onpointerdown={(e) => drag(w.id, e, 'move')}
          oncontextmenu={(e) => openMenu(store, e, `window · ${hello.name}`, [
            { label: 'Show it in its chain card', hint: 'UI', run: () => store.toggleCardSurface(w.id) },
            { label: 'Fit to the screen', run: () => store.moveWindow(w.id, firstPlacement(w.id, hello.surface!, 0, window.innerWidth, window.innerHeight)) },
            SEP,
            { label: 'Close', hint: '×', run: () => store.closeWindow(w.id) },
          ])}>
          <span class="dot"></span>
          <span class="name">{hello.name}</span>
          <span class="track" style:color={t?.color}>{t?.name ?? ''}</span>
          <button class="x" title="Close" aria-label="Close {hello.name}" onclick={() => store.closeWindow(w.id)}>×</button>
        </div>
        <div style:width="{hello.surface.w * w.scale}px" style:height="{hello.surface.h * w.scale}px">
          <SurfaceSlot {store} id={w.id} pri={100} z={31 + 2 * i} bare />
        </div>
        {#if hello.reports}<div class="rep" style:width="{hello.surface.w * w.scale}px"><Reports {store} id={w.id} max={24} /></div>{/if}
        <div class="foot"><div class="grip" role="separator" aria-label="Resize" onpointerdown={(e) => drag(w.id, e, 'size')}></div></div>
      </div>
    {/if}
  {/each}
{/if}

<style>
  .win { position: fixed; display: flex; flex-direction: column; background: #050507; border: 1px solid var(--c); border-radius: 4px; box-shadow: 0 14px 40px rgba(0, 0, 0, 0.6); overflow: hidden; }
  .bar { height: 24px; flex-shrink: 0; display: flex; align-items: center; gap: 7px; padding: 0 4px 0 8px; background: var(--card); border-bottom: 1px solid var(--line2); cursor: grab; user-select: none; touch-action: none; }
  .bar:active { cursor: grabbing; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--c); }
  .name { font: 700 12px var(--sans); }
  .track { font: 700 10px var(--mono); letter-spacing: 0.08em; }
  .x { margin-left: auto; width: 20px; height: 18px; border: 0; border-radius: 2px; background: transparent; color: var(--muted); font: 700 14px/1 var(--mono); padding: 0; }
  .x:hover { background: var(--line2); color: var(--text); }
  /* Protocol 0.5: the module's latest performance report, below its surface (the frame covers only the surface). */
  .rep { flex-shrink: 0; border-top: 1px solid var(--line2); }
  /* The module's frame sits above the window, so the resize corner lives in a strip below it. */
  .foot { height: 12px; flex-shrink: 0; display: flex; justify-content: flex-end; background: var(--card); border-top: 1px solid var(--line2); }
  .grip { width: 16px; height: 11px; cursor: nwse-resize; touch-action: none; background: linear-gradient(135deg, transparent 55%, var(--muted) 55%, var(--muted) 62%, transparent 62%, transparent 75%, var(--muted) 75%, var(--muted) 82%, transparent 82%); }
</style>
