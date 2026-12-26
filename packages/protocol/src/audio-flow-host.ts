import { decodeValue, encodeValue } from '@sandwichfarm/flow/cbor';
import { record, requireAudio } from './audio-flow-fields.ts';
import { interval, STEREO_BYTES } from './audio-flow-pcm.ts';
import { exclusiveRenderInput, hostSpan, whole } from './audio-flow-spans.ts';
import { EMPTY_EVENTS, liveMetadata } from './audio-flow-tempo.ts';
import { metadata, renderFields, timing, type AudioRender, type Metadata } from './audio-flow.ts';

type Transfer = { payload: AudioRender; transfer: ArrayBuffer[] };

function envelope(render: Record<string, unknown>, start: number, count: number, live?: Metadata | number): AudioRender {
  if (typeof live === 'number') {
    return { type: 'render', t0: start, frames: count, bpm: live, playing: true, events: EMPTY_EVENTS };
  }
  if (live) return { type: 'render', t0: start, frames: count, ...live };
  const meta = metadata(render, start, count);
  if (!meta.events.length) return { type: 'render', t0: start, frames: count, ...meta, events: EMPTY_EVENTS };
  // Arbitrary event data can contain tiny views of much larger allocations.
  // The bounded metadata codec snapshots only authorized bytes and rejects
  // unsafe shapes before the browser can clone their complete backing stores.
  const snapshot = decodeValue(encodeValue(meta));
  requireAudio(record(snapshot), 'worker metadata');
  return { type: 'render', t0: start, frames: count, ...timing(snapshot, start, count) };
}

function plane(data: Uint8Array<ArrayBuffer>, transfer: ArrayBuffer[], move: boolean): Float32Array {
  const bytes = whole(data);
  if (move || bytes !== data) transfer.push(bytes.buffer);
  return new Float32Array(bytes.buffer);
}

/** Prepare an immediate private post to the Wubl host worker. The receiving
 * host validates samples, capabilities and peak evidence before guest work. */
export function isolateRenderForHost(render: unknown, exclusive: boolean): Transfer {
  const live = liveMetadata(render);
  const grant = exclusive === true && (live !== undefined || exclusiveRenderInput(render));
  renderFields(render);
  const { t0, frames, input, sidechain } = render;
  interval(t0, frames);
  const payload = envelope(render, t0, frames, live);
  const transfer: ArrayBuffer[] = [];
  const bytes = frames * STEREO_BYTES;
  const main = hostSpan(input, bytes);
  requireAudio(input === undefined || main, 'effect input');
  if (main) payload.input = plane(main, transfer, grant === true || grant === main.buffer);
  const side = hostSpan(sidechain, bytes);
  if (side) payload.sidechain = plane(side, transfer, false);
  return { payload, transfer };
}
