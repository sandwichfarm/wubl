import {
  isFlowSurfaceOutput, type FlowSurfaceDraw, type FlowSurfaceEvent, type FlowSurfaceInput,
  type FlowSurfaceOutput, type ParamSpec,
} from '@wubl/protocol';
import { surfaceInput } from './flow-surface-input.ts';

interface SurfaceOptions {
  container: HTMLElement;
  title: string;
  size: { w: number; h: number };
  params: readonly Pick<ParamSpec, 'id' | 'min' | 'max'>[];
  send(payload: FlowSurfaceInput): void;
  param(id: string, value: number): void;
}

function paint(ctx: CanvasRenderingContext2D, item: FlowSurfaceDraw) {
  if (item.op === 'path') {
    ctx.beginPath();
    ctx.strokeStyle = item.color;
    ctx.lineWidth = item.width;
    ctx.lineJoin = 'round';
    ctx.moveTo(item.points[0]!, item.points[1]!);
    for (let i = 2; i < item.points.length; i += 2) ctx.lineTo(item.points[i]!, item.points[i + 1]!);
    ctx.stroke();
    return;
  }
  ctx.fillStyle = item.color;
  switch (item.op) {
    case 'rect':
      ctx.fillRect(item.x, item.y, item.w, item.h);
      break;
    case 'circle':
      ctx.beginPath();
      ctx.arc(item.x, item.y, item.r, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'text':
      ctx.font = item.size + 'px "JetBrains Mono", monospace';
      ctx.textBaseline = 'top';
      ctx.fillText(item.text, item.x, item.y);
      break;
  }
}

/** Allocate the raster only while visible. Cap it at the original 1280 × 480 pixel budget. */
function display(canvas: HTMLCanvasElement, { w, h }: SurfaceOptions['size']) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable for module surface');
  const scale = Math.min(4, Math.sqrt(1280 * 480 / (w * h)));
  const width = Math.max(1, Math.floor(w * scale));
  const height = Math.max(1, Math.floor(h * scale));
  return (list: FlowSurfaceDraw[]) => {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      ctx.setTransform(width / w, 0, 0, height / h, 0, 0);
    }
    ctx.clearRect(0, 0, w, h);
    for (const item of list) paint(ctx, item);
  };
}

function checkEdits(changes: NonNullable<FlowSurfaceOutput['params']>, params: SurfaceOptions['params']) {
  for (const { id, value } of changes) {
    const spec = params.find(p => p.id === id);
    if (!spec || value < spec.min || value > spec.max) throw new Error('Invalid surface parameter');
  }
}

/** A draw spends a single outstanding frame. Only a gesture can propose parameter changes. */
function presentation(canvas: HTMLCanvasElement, options: SurfaceOptions, signal: AbortSignal) {
  const { size, send, param, params } = options;
  const { w: width, h: height } = size;
  const draw = display(canvas, size);
  let visible = false;
  let pending = false;
  let gestures = 0;
  let submitted = 0;
  let next = 0;
  let raf = 0;
  const active = () => visible && !canvas.inert && !canvas.ownerDocument.hidden && !signal.aborted;
  function input(event: FlowSurfaceEvent) {
    if (event.type === 'pointermove' || event.type === 'keydown') gestures++;
    send({ type: 'surface', event });
  }
  const pointer = surfaceInput({ canvas, width, height, signal, active, send: input });

  function frame(time: number) {
    if (!visible || signal.aborted) return;
    raf = requestAnimationFrame(frame);
    if (!active()) return pointer.cancel();
    if (pending || time + 0.5 < next) return;
    const fps = Number(canvas.dataset.fps);
    next = time + 1000 / (fps === 15 || fps === 30 ? fps : 60);
    pointer.flush();
    submitted = gestures;
    pending = true;
    input({ type: 'frame', time, width, height });
  }
  function show(shown: boolean) {
    if (visible === shown || signal.aborted) return;
    visible = shown;
    canvas.tabIndex = shown ? 0 : -1;
    if (shown) raf = requestAnimationFrame(frame);
    else {
      cancelAnimationFrame(raf);
      pointer.cancel();
      canvas.blur();
      canvas.width = canvas.height = 1;
    }
  }
  function receive(payload: unknown) {
    if (signal.aborted || !isFlowSurfaceOutput(payload)) return false;
    const { draw: list, params: changes } = payload;
    if (list && !pending) throw new Error('Unsolicited surface drawing');
    if (changes) {
      if (!gestures) throw new Error('Unsolicited surface edit');
      checkEdits(changes, params);
      gestures--;
      if (submitted) submitted--;
      for (const { id, value } of changes) {
        if (!active()) break;
        param(id, value);
      }
    }
    if (list) {
      // Wasm calls and their replies are ordered. Discard unused gesture credits.
      gestures -= submitted;
      submitted = 0;
      pending = false;
      if (active()) draw(list);
    }
    return true;
  }
  signal.addEventListener('abort', () => cancelAnimationFrame(raf));
  return { show, receive };
}

/** A compiled guest supplies inert drawing commands. The host owns focus, pixels and input. */
export function prepareFlowSurface(options: SurfaceOptions) {
  const { container, title, size } = options;
  if (![size.w, size.h].every(n => Number.isInteger(n) && n > 0 && n <= 2048)) {
    throw new Error('Invalid module surface dimensions');
  }
  const canvas = container.ownerDocument.createElement('canvas');
  canvas.dataset.flowSurface = '';
  canvas.dataset.interactive = 'true';
  canvas.tabIndex = -1;
  canvas.width = canvas.height = 1;
  canvas.style.width = size.w + 'px';
  canvas.style.height = size.h + 'px';
  canvas.setAttribute('role', 'group');
  canvas.setAttribute('aria-label', title + ' controls');
  canvas.setAttribute('aria-description', 'Drag or use the arrow keys to adjust. Hold Shift for finer steps.');
  const controller = new AbortController();
  const { show, receive } = presentation(canvas, options, controller.signal);
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) show(entry.isIntersecting);
  });
  function dispose() {
    controller.abort();
    observer.disconnect();
    canvas.remove();
  }
  try {
    container.append(canvas);
  } catch (error) {
    dispose();
    throw error;
  }
  function start() {
    if (!controller.signal.aborted) observer.observe(canvas);
  }
  return { element: canvas, start, receive, dispose };
}
