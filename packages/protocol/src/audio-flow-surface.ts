import { finite, integer, parameter, record, requireAudio } from './audio-flow-fields.ts';

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
type Pointer = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

export type FlowSurfaceEvent =
  | ({ type: 'frame'; time: number } & Size)
  | ({ type: Pointer; pointerId: number } & Size & Point)
  | { type: 'keydown'; key: Arrow; shift: boolean };

export interface FlowSurfaceInput {
  type: 'surface';
  event: FlowSurfaceEvent;
}

export type FlowSurfaceDraw =
  | ({ op: 'rect'; w: number; h: number; color: string } & Point)
  | { op: 'path'; points: number[]; width: number; color: string }
  | ({ op: 'circle'; r: number; color: string } & Point)
  | ({ op: 'text'; size: number; text: string; color: string } & Point);

export type FlowSurfaceOutput =
  | { type: 'surface'; draw: FlowSurfaceDraw[]; params?: never }
  | { type: 'surface'; params: { id: string; value: number }[]; draw?: never };

/** A gesture asks the host to offer motion. Only the host can grant it. */
export interface FlowMotionRequest {
  type: 'motion';
  enabled: boolean;
}

export type FlowMotionInput =
  | { type: 'motion'; status: 'on' | 'off' | 'denied' | 'unavailable' }
  | { type: 'motion'; status: 'sample'; frame: number; beta: number; gamma: number; angle: 0 | 90 | 180 | 270 };

export function motionInput(m: Record<string, unknown>): FlowMotionInput {
  const { status, frame, beta, gamma, angle } = m;
  if (status !== 'sample') {
    requireAudio(status === 'on' || status === 'off' || status === 'denied' || status === 'unavailable', 'motion event');
    return { type: 'motion', status };
  }
  requireAudio(integer(frame, 0) && finite(beta) && Math.abs(beta) <= 180 && finite(gamma) && Math.abs(gamma) <= 90
    && (angle === 0 || angle === 90 || angle === 180 || angle === 270), 'motion event');
  return { type: 'motion', status, frame, beta, gamma, angle };
}

function coordinate(value: unknown): boolean {
  return finite(value) && Math.abs(value) <= 4096;
}

function position(item: Record<string, unknown>): boolean {
  return coordinate(item.x) && coordinate(item.y);
}

export function isSurfaceEvent(e: unknown): e is FlowSurfaceEvent {
  if (!record(e)) return false;
  if (e.type === 'keydown') {
    return typeof e.shift === 'boolean' && (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight');
  }
  if (!integer(e.width, 1, 2048) || !integer(e.height, 1, 2048)) return false;
  if (e.type === 'frame') return finite(e.time) && e.time >= 0;
  return (e.type === 'pointerdown' || e.type === 'pointermove' || e.type === 'pointerup' || e.type === 'pointercancel')
    && integer(e.pointerId, 0) && position(e);
}

function length(value: unknown): boolean {
  return finite(value) && value >= 0 && value <= 4096;
}

function primitive(item: Record<string, unknown>): boolean {
  if (!position(item)) return false;
  switch (item.op) {
    case 'rect': return length(item.w) && length(item.h);
    case 'circle': return length(item.r);
    case 'text': return finite(item.size) && item.size >= 6 && item.size <= 64 && typeof item.text === 'string' && item.text.length <= 128;
    default: return false;
  }
}

function displayList(draw: unknown): boolean {
  if (!Array.isArray(draw) || draw.length > 64) return false;
  let points = 0;
  for (const command of draw) {
    if (!record(command) || typeof command.color !== 'string' || !/^#[\da-f]{6}([\da-f]{2})?$/i.test(command.color)) return false;
    if (command.op === 'path') {
      const { width, points: path } = command;
      if (!finite(width) || width <= 0 || width > 32 || !Array.isArray(path) || path.length < 4 || path.length % 2) return false;
      points += path.length / 2;
      if (points > 512) return false;
      for (const value of path) if (!coordinate(value)) return false;
    } else if (!primitive(command)) return false;
  }
  return true;
}

function edits(params: unknown): boolean {
  if (!Array.isArray(params) || params.length < 1 || params.length > 4) return false;
  const ids = new Set<string>();
  for (const change of params) {
    if (!parameter(change) || ids.has(change.id)) return false;
    ids.add(change.id);
  }
  return true;
}

export function isFlowSurfaceOutput(value: unknown): value is FlowSurfaceOutput {
  if (!record(value) || value.type !== 'surface') return false;
  if (value.draw === undefined) return edits(value.params);
  return value.params === undefined && displayList(value.draw);
}
