import type { FlowSurfaceEvent } from '@wubl/protocol';

type PointerInput = Extract<FlowSurfaceEvent, { pointerId: number }>;
type Arrow = Extract<FlowSurfaceEvent, { key: string }>['key'];

function arrow(key: string): key is Arrow {
  return key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown';
}

function coordinate(client: number, start: number, extent: number, size: number) {
  // A captured pointer can travel well outside the canvas.
  return Math.max(-4096, Math.min(4096, (client - start) * size / extent));
}

export function surfaceInput(options: {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  signal: AbortSignal;
  active(): boolean;
  send(event: FlowSurfaceEvent): void;
}) {
  const { canvas, width, height, signal, active, send } = options;
  const held = new Set<string>();
  let drag: PointerInput | undefined;
  let move: PointerInput | undefined;
  function point(e: PointerEvent, type: PointerInput['type']): PointerInput | undefined {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    return {
      type, pointerId: e.pointerId, width, height,
      x: coordinate(e.clientX, rect.left, rect.width, width),
      y: coordinate(e.clientY, rect.top, rect.height, height),
    };
  }
  function flush() {
    if (move) send(move);
    move = undefined;
  }
  function end(e?: PointerEvent) {
    if (!drag || (e && e.pointerId !== drag.pointerId)) return;
    const { pointerId } = drag;
    const up = e?.type === 'pointerup' && active() && point(e, 'pointerup');
    const last = up || { ...drag, type: 'pointercancel' as const };
    drag = undefined;
    if (up) flush();
    move = undefined;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    send(last);
  }
  function cancel() {
    held.clear();
    end();
  }
  canvas.addEventListener('pointerdown', e => {
    if (!active() || drag || e.button !== 0 || !e.isPrimary) return;
    drag = point(e, 'pointerdown');
    if (!drag) return;
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({ preventScroll: true });
    send(drag);
  }, { signal });
  canvas.addEventListener('pointermove', e => {
    if (drag?.pointerId === e.pointerId && active()) move = point(e, 'pointermove');
  }, { signal });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(type, end, { signal });
  }
  canvas.addEventListener('blur', cancel, { signal });
  canvas.addEventListener('keydown', e => {
    const key = e.key.toLowerCase();
    if (/^[qwer]$/.test(key)) held.add(key);
    // Keep host shortcuts, including the four encoder chords, in the studio.
    if (!active() || !arrow(e.key) || e.altKey || e.ctrlKey || e.metaKey || held.size) return;
    e.preventDefault();
    e.stopPropagation();
    send({ type: 'keydown', key: e.key, shift: e.shiftKey });
  }, { signal });
  canvas.addEventListener('keyup', e => held.delete(e.key.toLowerCase()), { signal });
  return { flush, cancel };
}
