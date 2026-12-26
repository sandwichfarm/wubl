import type { Block as WorkBlock, Work, Result } from '@sandwichfarm/flow/types';
import type { Render, DeviceEvent, Block, Hello } from './index.ts';
import { flowPayload } from './flow.ts';
import { MAX_OFFLINE_BLOCKS, OFFLINE_BLOCK_FRAMES } from './render-capabilities.ts';
import { finite, identifier, integer, parameter, record, requireAudio } from './audio-flow-fields.ts';
import { bytes, interval, plane, readPcm, stereo, STEREO_BYTES, validPcm, writeBus, writePcm } from './audio-flow-pcm.ts';

export const AUDIO_PROFILE = 'wubl.audio/1';

type Timing = Omit<Render, 'type' | 't0' | 'frames' | 'input' | 'sidechain'>;
export type Metadata = Timing & { hasInput?: true; hasSidechain?: true };
export type AudioRender = Timing & { type: 'render'; t0: number; frames: number; input?: Float32Array; sidechain?: Float32Array };

function validZone(event: Record<string, unknown>): boolean {
  return identifier(event.sample) && integer(event.start, 0) && integer(event.frames, 1)
    && Number.isSafeInteger(event.start + event.frames) && finite(event.semis) && finite(event.gain)
    && (event.reverse === undefined || typeof event.reverse === 'boolean');
}

function validEvent(e: Record<string, unknown>): boolean {
  switch (e.kind) {
    case 'panic': return true;
    case 'data': return e.data !== undefined;
    case 'param': return parameter(e);
    case 'on': return integer(e.note, 0, 127) && finite(e.vel);
    case 'off': return integer(e.note, 0, 127);
    case 'fx': return integer(e.note, 0, 127) && parameter(e);
    case 'zone': return integer(e.note, 0, 127) && validZone(e);
    default: return false;
  }
}

export function checkEvents(events: unknown, start: number, count: number): asserts events is readonly DeviceEvent[] {
  requireAudio(Array.isArray(events), 'events');
  let previous = start;
  for (const event of events) {
    requireAudio(record(event) && integer(event.t, previous, start + count - 1) && validEvent(event), 'timed event');
    previous = event.t;
  }
}

export function timing(source: Record<string, unknown>, start: number, count: number): Timing {
  const { bpm, playing, events, offline, recording, offlineBlockFrames } = source;
  requireAudio(finite(bpm) && bpm > 0 && typeof playing === 'boolean', 'clock');
  checkEvents(events, start, count);
  requireAudio((offline === undefined || offline === true) && (recording === undefined || recording === true), 'flags');
  if (offlineBlockFrames !== undefined) {
    const size = OFFLINE_BLOCK_FRAMES;
    requireAudio(offlineBlockFrames === size && offline && !recording && !events.length && !source.hasSidechain
      && count > size && count <= size * MAX_OFFLINE_BLOCKS && count % size === 0, 'offline span');
  }
  if (!offline && !recording && !offlineBlockFrames) return { bpm, events, playing };
  return {
    events, bpm, playing,
    ...(offline && { offline }),
    ...(recording && { recording }),
    ...(offlineBlockFrames && { offlineBlockFrames }),
  };
}

// Only outgoing events can have explicit undefined fields, for example in module-defined data.
export function metadata(render: Record<string, unknown>, start: number, count: number, hello?: Hello): Metadata {
  let meta = timing(render, start, count);
  if (!meta.events.length) return meta;
  const events = flowPayload(meta.events);
  if (events !== meta.events) {
    checkEvents(events, start, count);
    meta = { ...meta, events };
  }
  if (hello && !hello.samples) requireAudio(!meta.events.some(event => event.kind === 'zone'), 'undeclared sample player');
  return meta;
}

export function declarePlanes(meta: Metadata, main: boolean, sidechain: boolean, hello?: Hello): void {
  if (main) meta.hasInput = true;
  if (sidechain) {
    requireAudio(!meta.offlineBlockFrames, 'offline sidechain');
    meta.hasSidechain = true;
  }
  if (!hello) return;
  requireAudio(!meta.hasInput || hello.role === 'effect', 'instrument input');
  requireAudio(!meta.hasSidechain || hello.sidechain, 'undeclared sidechain');
  requireAudio(!meta.offlineBlockFrames || hello.offlineSpans, 'undeclared offline span');
}

export function renderFields(render: unknown): asserts render is Record<string, unknown> & { t0: number; frames: number } {
  requireAudio(record(render) && render.type === 'render', 'render');
  requireAudio(typeof render.t0 === 'number' && typeof render.frames === 'number', 'interval');
}

/** The shell owns both source buffers. Snapshot the planes in input, sidechain order. */
export function encodeAudioWork(render: unknown, hello?: Hello): Work & { input: Uint8Array; meta: Metadata; bypass?: DataView } {
  renderFields(render);
  const { t0: start, frames: count, input: main, sidechain: side } = render;
  interval(start, count);
  requireAudio(main === undefined || stereo(main, count), 'effect input');
  const meta = metadata(render, start, count, hello);
  const sidechain = stereo(side, count) && validPcm(side) ? side : undefined;
  declarePlanes(meta, !!main, !!sidechain, hello);
  const outputBytes = count * STEREO_BYTES;
  const input = new Uint8Array((Number(!!main) + Number(!!sidechain)) * outputBytes);
  const view = new DataView(input.buffer);
  const bypass = main && writeBus(view, main);
  if (sidechain) writePcm(view, main ? outputBytes : 0, sidechain);
  // The session sends only the input bytes and metadata. Bypass stays on the host.
  return { start, count, input, outputBytes, meta, bypass };
}

export function planeFlags(meta: unknown, start: number, count: number): asserts meta is Record<string, unknown> {
  interval(start, count);
  requireAudio(record(meta), 'work metadata');
  const { hasInput, hasSidechain } = meta;
  requireAudio((hasInput === undefined || hasInput === true) && (hasSidechain === undefined || hasSidechain === true), 'plane flags');
}

/** One bad sidechain is silence. A declared plane with missing bytes breaks the record. */
export function decodeAudioWork(block: WorkBlock): AudioRender {
  const { start, count, meta } = block;
  planeFlags(meta, start, count);
  const { hasInput, hasSidechain } = meta;
  const size = count * STEREO_BYTES;
  bytes(block.output, size);
  const view = bytes(block.input, (Number(!!hasInput) + Number(!!hasSidechain)) * size);
  const result: AudioRender = { type: 'render', t0: start, frames: count, ...timing(meta, start, count) };
  if (hasInput) result.input = plane(view, count, 'bus');
  if (hasSidechain) {
    const sidechain = new Float32Array(count * 2);
    if (readPcm(view, hasInput ? size : 0, sidechain)) result.sidechain = sidechain;
  }
  return result;
}

export function durationValue(ms: unknown): number | undefined {
  if (ms === undefined) return;
  requireAudio(finite(ms) && ms >= 0, 'render duration');
  return ms;
}

function duration(value: unknown): { ms: number } | undefined {
  const ms = durationValue(value);
  if (ms !== undefined) return { ms };
}

/** Copy a synchronous DSP answer into the projection's borrowed result span. */
export function writeAudioResult(block: WorkBlock, rendered: Block): { ms: number } | undefined {
  interval(block.start, block.count);
  requireAudio(rendered.type === 'block' && rendered.t0 === block.start && rendered.frames === block.count, 'result interval');
  requireAudio(stereo(rendered.pcm, block.count), 'result length or encoding');
  const timing = duration(rendered.ms);
  const size = block.count * STEREO_BYTES;
  const source = record(block.meta) && block.meta.hasInput === true
    ? new DataView(block.input.buffer, block.input.byteOffset, size) : undefined;
  writePcm(bytes(block.output, size), 0, rendered.pcm, source);
  return timing;
}

/** The session already matched the work ordinal. Return an exclusively owned stereo buffer. */
export function decodeAudioResult(result: Result, bypass?: DataView): Block & { pcm: Float32Array } {
  const { start, count, meta, data } = result;
  interval(start, count);
  requireAudio(meta === undefined || record(meta), 'result metadata');
  const pcm = plane(bytes(data, count * STEREO_BYTES), count, bypass);
  return { type: 'block', t0: start, frames: count, pcm, ...duration(meta?.ms) };
}
