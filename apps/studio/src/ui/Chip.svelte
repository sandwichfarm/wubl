<script lang="ts">
  import type { liveControl } from './live-control.ts';

  /**
   * A header value: drag ↕ or scroll to step, click to type (when `onedit` is given),
   * double-click to reset, ↑/↓ when focused. One widget for BPM, swing, octave, velocity…
   */
  let { label, value, color = 'var(--text)', title = '', class: cls = '', control, onstep, onedit, onreset, onclick }: {
    label: string; value: string; color?: string; title?: string; class?: string;
    control?: ReturnType<typeof liveControl>;
    onstep?: (dir: number, fine: boolean) => void;
    onedit?: (text: string) => void;
    onreset?: () => void;
    onclick?: () => void;
  } = $props();

  let editing = $state(false);
  let drag: { y: number; acc: number; moved: boolean } | null = null;

  function down(e: PointerEvent) {
    if (e.button !== 0 || e.ctrlKey) return;
    if (!onstep || editing) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag = { y: e.clientY, acc: 0, moved: false };
  }
  function move(e: PointerEvent) {
    if (!drag || !onstep) return;
    const dy = drag.y - e.clientY;
    drag.y = e.clientY;
    drag.acc += dy;
    const unit = e.shiftKey ? 12 : 5;
    while (Math.abs(drag.acc) >= unit) {
      const dir = Math.sign(drag.acc);
      drag.acc -= dir * unit;
      drag.moved = true;
      onstep(dir, e.shiftKey);
    }
  }
  function up() {
    const d = drag;
    drag = null;
    if (d && !d.moved) click();
  }
  let clickTimer = 0;
  function click() {
    // Wait a beat so a double-click (reset) never opens the text field first.
    clearTimeout(clickTimer);
    clickTimer = window.setTimeout(() => { if (onedit) editing = true; else onclick?.(); }, onreset ? 220 : 0);
  }
  function dbl() { clearTimeout(clickTimer); onreset?.(); }
  function wheel(e: WheelEvent) {
    if (!onstep) return;
    e.preventDefault();
    onstep(e.deltaY < 0 ? 1 : -1, e.shiftKey);
  }
  function key(e: KeyboardEvent) {
    if (!onstep) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); onstep(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey); }
  }
</script>

<div class="chip {cls}" class:ns={!!onstep} title={control?.title ?? title}>
  <span class="k">{label}</span>
  {#if editing && onedit}
    <!-- svelte-ignore a11y_autofocus -->
    <input class="v" style:color {value} autofocus aria-label={label}
      onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { onedit((e.currentTarget as HTMLInputElement).value); editing = false; } else if (e.key === 'Escape') editing = false; }}
      onblur={(e) => { onedit((e.currentTarget as HTMLInputElement).value); editing = false; }} />
  {:else}
    <button class="v" style:color aria-label={`${label} ${value}`} {...control}
      onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={() => (drag = null)}
      onclick={(e) => { if (!onstep) { e.preventDefault(); click(); } }}
      onwheel={wheel} onkeydown={key} ondblclick={dbl}>{value}</button>
  {/if}
</div>

<style>
  .chip { display: flex; align-items: center; gap: 6px; padding: 0 9px; border-right: 1px solid var(--line); height: 100%; }
  .k { font-family: var(--mono); font-size: 9px; letter-spacing: 0.12em; color: var(--muted); }
  .v { font-family: var(--mono); font-size: 13px; font-weight: 800; background: none; border: 0; padding: 0; min-width: 1ch; touch-action: none; }
  .ns .v { cursor: ns-resize; }
  input.v { width: 7ch; background: var(--ground); border: 1px solid var(--orange); border-radius: 2px; padding: 0 3px; }
</style>
