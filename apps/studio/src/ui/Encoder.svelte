<script lang="ts">
  import { formatParam, paramFromUnit, unitFromParam, type ParamSpec } from '@wubl/protocol';

  let { spec, value, color, keyName = '', size = 52, onchange }: {
    spec: ParamSpec; value: number; color: string; keyName?: string; size?: number; onchange: (v: number) => void;
  } = $props();

  const C = 125.66;
  const ARC = 94.25;
  const unit = $derived(unitFromParam(spec, value));
  const dash = $derived(`${(ARC * Math.min(1, Math.max(0, unit))).toFixed(2)} ${C}`);
  let drag: { y: number; u: number } | null = null;

  function down(e: PointerEvent) {
    if (e.button !== 0 || e.ctrlKey) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag = { y: e.clientY, u: unit };
  }
  function move(e: PointerEvent) {
    if (!drag) return;
    const range = e.shiftKey ? 800 : 200;
    onchange(paramFromUnit(spec, drag.u + (drag.y - e.clientY) / range));
  }
  function up() { drag = null; }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    const step = spec.options ? 1 / Math.max(1, spec.options.length - 1) : e.shiftKey ? 0.002 : 0.01;
    onchange(paramFromUnit(spec, unit + (e.deltaY < 0 ? step : -step)));
  }
  function key(e: KeyboardEvent) {
    const step = spec.options ? 1 / Math.max(1, spec.options.length - 1) : e.shiftKey ? 0.002 : 0.02;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); onchange(paramFromUnit(spec, unit + step)); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); onchange(paramFromUnit(spec, unit - step)); }
  }
</script>

<div class="enc">
  <svg
    width={size} height={size} viewBox="0 0 52 52" role="slider" tabindex="0"
    aria-label={spec.name} aria-valuemin={spec.min} aria-valuemax={spec.max} aria-valuenow={value} aria-valuetext={formatParam(spec, value)}
    onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onwheel={wheel} onkeydown={key}
    ondblclick={() => onchange(spec.default)}
  >
    <circle cx="26" cy="26" r="20" fill="none" stroke="#24242C" stroke-width="6" stroke-dasharray="94.25 125.66" stroke-linecap="round" transform="rotate(135 26 26)" />
    <circle cx="26" cy="26" r="20" fill="none" stroke={color} stroke-width="6" stroke-dasharray={dash} stroke-linecap="round" transform="rotate(135 26 26)" />
    <circle cx="26" cy="26" r="11" fill={color} />
  </svg>
  <span class="name">{keyName ? `${keyName} · ` : ''}{spec.name}</span>
  <span class="val">{formatParam(spec, value)}</span>
</div>

<style>
  .enc { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0; }
  svg { cursor: ns-resize; touch-action: none; border-radius: 50%; }
  .name { font-family: var(--mono); font-size: 10px; color: var(--muted); white-space: nowrap; }
  .val { font-family: var(--mono); font-size: 12px; font-weight: 800; white-space: nowrap; }
</style>
