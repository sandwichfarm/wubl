import type { Block as WorkBlock, Work, Result } from '@sandwichfarm/flow/types';
import type { Block, Hello } from './index.ts';
import { record, requireAudio } from './audio-flow-fields.ts';
import { interval, STEREO_BYTES } from './audio-flow-pcm.ts';
import { declarePlanes, durationValue, metadata, planeFlags, renderFields, timing, type AudioRender, type Metadata } from './audio-flow.ts';
import { liveMetadata, liveRender } from './audio-flow-tempo.ts';
import { classify, exactBacking, exclusiveRenderInput, mainSpan, sideSpan, whole } from './audio-flow-spans.ts';

type NativeWork = Work & { meta: number | Metadata; bypass?: DataView };

/** The session owns transport. Only the matching host reservation can use bypass. */
export function encodeNativeAudioWork(render: unknown, hello: Hello, exclusive = false, scalarTempo = false): NativeWork {
  const live = scalarTempo === true ? liveMetadata(render) : undefined;
  const grant = exclusive === true && live === undefined ? exclusiveRenderInput(render) : undefined;
  renderFields(render);
  requireAudio(hello, 'missing capabilities');
  const { t0: start, frames: count, input, sidechain } = render;
  interval(start, count);
  const outputBytes = count * STEREO_BYTES;
  const meta = live ?? metadata(render, start, count, hello);
  const work: NativeWork = { carrier: 'native', start, count, outputBytes, meta };
  const main = mainSpan(input, work);
  const auxiliary = sideSpan(sidechain, outputBytes);
  if (live === undefined && typeof meta !== 'number') declarePlanes(meta, !!main, !!auxiliary, hello);
  else if (main) {
    requireAudio(hello.role === 'effect', 'instrument input');
    if (typeof meta !== 'number') meta.hasInput = true;
  }
  if (main) {
    work.input = whole(main);
    work.moveInput = work.input !== main || (exclusive === true && (live !== undefined || grant === main.buffer));
  }
  if (auxiliary) attachSide(work, auxiliary, !!main);
  return work;
}

type Span = Uint8Array<ArrayBuffer>;

function attachSide(work: NativeWork, side: Span, hasMain: boolean): void {
  const bytes = whole(side);
  if (hasMain) {
    work.auxiliary = bytes;
    work.moveAuxiliary = bytes !== side;
  } else {
    work.input = bytes;
    work.moveInput = bytes !== side;
  }
}

/** The host has admitted the samples. Verify layout, disjointness and clock
 * before lending views of the private, zeroed destination and input planes. */
export function decodeNativeAudioWork(block: WorkBlock): AudioRender & { destination: Float32Array } {
  const { start, count, meta, auxiliary } = block;
  requireAudio(block.carrier === 'native', 'carrier');
  if (typeof meta === 'number') return liveRender(block, meta);
  planeFlags(meta, start, count);
  const size = count * STEREO_BYTES;
  const main = meta.hasInput;
  const side = meta.hasSidechain;
  requireAudio(!!(main && side) === (auxiliary !== undefined), 'auxiliary presence');
  const output = exactBacking(block.output, size);
  const primary = exactBacking(block.input, main || side ? size : 0);
  requireAudio(primary !== output, 'input alias');
  const result: AudioRender & { destination: Float32Array } = {
    type: 'render', t0: start, frames: count, ...timing(meta, start, count), destination: new Float32Array(output),
  };
  if (main) result.input = new Float32Array(primary);
  if (side) {
    const source = auxiliary === undefined ? primary : exactBacking(auxiliary, size);
    requireAudio(!main || (source !== primary && source !== output), 'sidechain alias');
    result.sidechain = new Float32Array(source);
  }
  return result;
}

/** Validate all returned bits on the trusted host before publishing the block or its reports. */
export function decodeNativeAudioResult(result: Result, bypass?: DataView): Block & { pcm: Float32Array<ArrayBuffer> } {
  const { start, count, meta, elapsedMs } = result;
  interval(start, count);
  requireAudio(meta === undefined || record(meta), 'result metadata');
  const measured = durationValue(meta?.ms);
  const ms = elapsedMs === undefined ? measured : durationValue(elapsedMs);
  const size = count * STEREO_BYTES;
  const buffer = exactBacking(result.data, size);
  if (bypass) requireAudio(bypass.buffer !== buffer && bypass.byteLength === size, 'main witness');
  const pcm = new Float32Array(buffer);
  requireAudio(classify(pcm, bypass) !== 'invalid', 'sample value');
  return ms === undefined ? { type: 'block', t0: start, frames: count, pcm } : { type: 'block', t0: start, frames: count, pcm, ms };
}
