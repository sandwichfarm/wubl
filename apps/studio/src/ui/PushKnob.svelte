<script lang="ts">
  import { RENDER_REASON } from '../live-render.ts';
  import { P3 } from '../push/protocol.ts';
  import { KnobDrag, pressKnob, turnKnob } from './push-input.svelte.ts';

  let { cc, label, value, position, color, send, caption = '', pressCC, action, pressHeld = false }: {
    cc: number; label: string; value: string; position: number | null; color: string;
    send: (bytes: number[], fine?: boolean) => void; caption?: string; pressCC?: number; action?: string; pressHeld?: boolean;
  } = $props();

  let drag = $state.raw<{ id: number; knob: KnobDrag } | null>(null);
  const jog = $derived(cc === P3.jog);
  const pressHint = $derived(pressHeld ? RENDER_REASON + ' ' : action ? 'Click to ' + action + ' · ' : '');
  const unit = $derived(Math.max(0, Math.min(1, position ?? 0.5)));
  const turn = (delta: number, shift: boolean) => turnKnob(send, cc, delta, shift);

  function start(e: PointerEvent) {
    if (e.button !== 0 || drag !== null) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, knob: new KnobDrag(e, send, cc, pressCC) };
  }
  function move(e: PointerEvent) {
    if (drag?.id === e.pointerId) drag.knob.move(e);
  }
  function end(e: PointerEvent) {
    if (drag?.id !== e.pointerId) return;
    const { knob } = drag;
    drag = null;
    knob.end(e.type === 'pointerup');
  }
  function key(e: KeyboardEvent) {
    if (!['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].includes(e.key)) return;
    e.preventDefault();
    turn(e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : -1, e.shiftKey);
  }
</script>

<button role="slider" aria-label={label} aria-valuenow={Math.round(unit * 100)} aria-valuetext={value || 'Unassigned'}
  data-encoder={cc} data-cc={pressCC} class:jog class:drag={drag !== null}
  aria-describedby={pressHeld ? 'render-reason' : undefined}
  title={`${label} ${value} · ${pressHint}Drag, scroll or use arrow keys · Shift for ${jog ? 'tracks or pages' : 'fine control'}`}
  onpointerdown={start} onpointermove={move} onlostpointercapture={end} onpointercancel={end} onpointerup={end}
  onclick={e => { if (e.detail === 0) pressKnob(send, pressCC); }}
  onkeydown={key} onwheel={e => { e.preventDefault(); turn(-Math.sign(e.deltaY), e.shiftKey); }}>
  <svg viewBox="0 0 40 40" fill="none" stroke-width="3" aria-hidden="true">
    <circle cx="20" cy="20" r="17" stroke="#363640" pathLength="100" stroke-dasharray="75 25" transform="rotate(135 20 20)" />
    <circle cx="20" cy="20" r="17" stroke={position === null ? 'none' : color} pathLength="100" stroke-dasharray={`${75 * unit} 100`} transform="rotate(135 20 20)" />
    <circle cx="20" cy="20" r="13" fill="#202027" />
    {#if jog}
      <circle cx="20" cy="20" r="12" stroke="#595965" stroke-width="2" stroke-dasharray="0.5 1.6" />
      <path d="m18 15 6 5-6 5z" fill={pressHeld ? 'var(--muted)' : color} />
    {:else}
      <path d="M20 8 L20 17" stroke={position === null ? '#62626d' : 'currentColor'} transform={`rotate(${270 * unit - 135} 20 20)`} />
    {/if}
  </svg>
  {#if caption}<span>{caption}</span>{/if}
</button>

<style>
  button { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 0; background: transparent; border: 0; cursor: ns-resize; touch-action: none; }
  button:hover, .drag { background: var(--line); }
  svg { width: 36px; height: 36px; flex-shrink: 0; }
  .jog svg { width: 48px; height: 48px; }
  span { font: 9px var(--mono); letter-spacing: .06em; color: var(--soft); overflow: hidden; max-width: 100%; white-space: nowrap; text-overflow: ellipsis; }
  @media (max-height: 700px) { svg { width: 28px; height: 28px; } }
</style>
