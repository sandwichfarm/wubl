<script lang="ts">
  import { CC } from '../push/protocol.ts';

  let { cc, label, value, position, color, send, caption = '' }: {
    cc: number; label: string; value: string; position: number | null; color: string;
    send: (bytes: number[], fine?: boolean) => void; caption?: string;
  } = $props();

  let drag = $state<number | null>(null);
  const unit = $derived(Math.max(0, Math.min(1, position ?? 0.5)));
  const touch = (on: boolean, shift = false) => {
    const note = cc === CC.tempo ? 10 : cc === CC.swing ? 9 : cc - CC.encoder;
    send([0x90, note, on ? 127 : 0], shift);
  };

  function turn(delta: number, shift: boolean) {
    if (delta) send([0xb0, cc, Math.max(-63, Math.min(63, delta)) & 127], shift);
  }
  function start(e: PointerEvent) {
    if (e.button !== 0 || drag !== null) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag = e.clientY;
    touch(true, e.shiftKey);
  }
  function move(e: PointerEvent) {
    if (drag === null || !(e.currentTarget as Element).hasPointerCapture(e.pointerId)) return;
    const delta = Math.trunc((drag - e.clientY) / 4);
    drag -= delta * 4;
    turn(delta, e.shiftKey);
  }
  function end() {
    if (drag === null) return;
    drag = null;
    touch(false);
  }
  function key(e: KeyboardEvent) {
    if (!['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].includes(e.key)) return;
    e.preventDefault();
    turn(e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : -1, e.shiftKey);
  }
</script>

<button role="slider" aria-label={label} aria-valuenow={Math.round(unit * 100)} aria-valuetext={value || 'Unassigned'}
  data-encoder={cc} class:drag={drag !== null} title={`${label} ${value} · drag up or down, scroll or use arrow keys · Shift for fine control`}
  onpointerdown={start} onpointermove={move} onlostpointercapture={end} onpointercancel={end} onpointerup={end}
  onkeydown={key} onwheel={e => { e.preventDefault(); turn(-Math.sign(e.deltaY), e.shiftKey); }}>
  <svg viewBox="0 0 40 40" fill="none" stroke-width="3" aria-hidden="true">
    <circle cx="20" cy="20" r="17" stroke="#363640" pathLength="100" stroke-dasharray="75 25" transform="rotate(135 20 20)" />
    <circle cx="20" cy="20" r="17" stroke={position === null ? 'none' : color} pathLength="100" stroke-dasharray={`${75 * unit} 100`} transform="rotate(135 20 20)" />
    <circle cx="20" cy="20" r="13" fill="#202027" />
    <path d="M20 8 L20 17" stroke={position === null ? '#62626d' : 'currentColor'} transform={`rotate(${270 * unit - 135} 20 20)`} />
  </svg>
  {#if caption}<span>{caption}</span>{/if}
</button>

<style>
  button { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 0; background: transparent; border: 0; cursor: ns-resize; touch-action: none; }
  button:hover, .drag { background: var(--line); }
  svg { width: 36px; height: 36px; flex-shrink: 0; }
  span { font: 9px var(--mono); letter-spacing: .06em; color: var(--soft); }
  @media (max-height: 700px) { svg { width: 28px; height: 28px; } }
</style>
