import type { Block as WorkBlock } from '@sandwichfarm/flow/types';
import { finite, integer, record, requireAudio } from './audio-flow-fields.ts';
import { interval, STEREO_BYTES } from './audio-flow-pcm.ts';
import { exactBacking, hasBytes } from './audio-flow-spans.ts';
import { checkEvents, type AudioRender, type Metadata } from './audio-flow.ts';

const LIVE_FRAMES = 512;
export const EMPTY_EVENTS = Object.freeze([]);
const keys = Reflect.ownKeys;
const descriptor = Object.getOwnPropertyDescriptor;
const fields = ['type', 't0', 'frames', 'events', 'bpm', 'playing', 'input'] as const;

function tempo(value: unknown): asserts value is number {
  requireAudio(finite(value) && value > 0 && (!Number.isInteger(value) || Number.isSafeInteger(value)), 'clock');
}

const notes = {
  on: ['t', 'kind', 'note', 'vel'],
  off: ['t', 'kind', 'note'],
  param: ['t', 'kind', 'id', 'value'],
  panic: ['t', 'kind'],
} as const;

function dataFields(value: object, names: readonly string[], length: number): boolean {
  for (let i = 0; i < length; i++) {
    const field = descriptor(value, names[i]!);
    if (!field?.enumerable || !Object.hasOwn(field, 'value')) return false;
  }
  return true;
}

// The semantic check below establishes that every field in these exact
// records is a scalar. Other shapes need normalization and alias checks.
function scalarEvent(event: unknown): boolean {
  if (!record(event)) return false;
  const kind: unknown = descriptor(event, 'kind')?.value;
  if (typeof kind !== 'string' || !Object.hasOwn(notes, kind)) return false;
  const names = notes[kind as keyof typeof notes];
  return keys(event).length === names.length && dataFields(event, names, names.length);
}

function liveEvents(events: unknown): events is unknown[] {
  if (!Array.isArray(events) || Object.getPrototypeOf(events) !== Array.prototype || events.length > 4) return false;
  if (keys(events).length !== events.length + 1) return false;
  for (let i = 0; i < events.length; i++) {
    const item = descriptor(events, i);
    if (!item?.enumerable || !Object.hasOwn(item, 'value') || !scalarEvent(item.value)) return false;
  }
  return true;
}

// Inspect the complete envelope before any reads. An accessor could otherwise
// remove a sidechain or replace itself while authorizing its own alias.
export function liveMetadata(render: unknown): number | Metadata | undefined {
  if (!record(render) || 'sidechain' in render) return;
  const length = 'input' in render ? fields.length : fields.length - 1;
  if (keys(render).length !== length || !dataFields(render, fields, length)) return;
  if (render.frames !== LIVE_FRAMES || render.playing !== true || !integer(render.t0, 0)) return;
  const { events, bpm } = render;
  if (!liveEvents(events)) return;
  tempo(bpm);
  if (!events.length) return bpm;
  checkEvents(events, render.t0, LIVE_FRAMES);
  return { bpm, events, playing: true };
}

/** A single scalar announces no sidechain. The exact primary span indicates
 * the presence of the main input, including a silent probe of an effect. */
export function liveRender(block: WorkBlock, bpm: number): AudioRender & { destination: Float32Array } {
  const { start, count, input } = block;
  interval(start, count);
  tempo(bpm);
  requireAudio(count === LIVE_FRAMES && block.auxiliary === undefined, 'live span');
  const bytes = LIVE_FRAMES * STEREO_BYTES;
  const output = exactBacking(block.output, bytes);
  const main = hasBytes(input);
  const primary = exactBacking(input, main ? bytes : 0);
  requireAudio(primary !== output, 'input alias');
  const render: AudioRender & { destination: Float32Array } = {
    type: 'render', t0: start, frames: count, bpm, playing: true, events: EMPTY_EVENTS, destination: new Float32Array(output),
  };
  if (main) render.input = new Float32Array(primary);
  return render;
}
