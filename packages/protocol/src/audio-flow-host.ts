import { decodeValue, encodeValue, MAX_METADATA_BYTES } from '@sandwichfarm/flow/cbor';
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

// Reserve 64 bytes for the clock and outer headers. Each field costs at
// most 16 bytes for headers and a scalar, plus three per UTF-16 code unit.
// Fall back to the exact codec when the estimate runs out, including for
// large but valid numeric lists. Never borrow sparse or accessor-backed data.
function scalarBudget(value: unknown, depth: number, left: number): number {
  const list = Array.isArray(value);
  if (!list && (!record(value) || ArrayBuffer.isView(value))) return -1;
  if (list) requireAudio(value.length <= MAX_METADATA_BYTES, 'event array');
  let entries = 0;
  for (const key in value) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    requireAudio(field && Object.hasOwn(field, 'value'), 'event field');
    const child: unknown = field.value;
    entries++;
    left -= 16 + 3 * key.length;
    if (typeof child === 'string') left -= 3 * child.length;
    else if (child !== null && typeof child === 'object') left = depth ? scalarBudget(child, depth - 1, left) : -1;
    else if (child !== null && child !== undefined && typeof child !== 'number' && typeof child !== 'boolean') return -1;
    if (left < 0) return -1;
  }
  return list && entries !== value.length ? -1 : left;
}

/** Borrow until the immediate private post. The sink supplies PCM later.
 * Snapshot complex metadata once, before a subview can clone a whole slab. */
export function isolateStageEvents(
  events: readonly unknown[], clock: Pick<AudioRender, 't0' | 'frames' | 'bpm' | 'playing'>,
): readonly unknown[] {
  if (!events.length) return EMPTY_EVENTS;
  if (scalarBudget(events, 2, MAX_METADATA_BYTES - 64) >= 0) return events;
  const { t0, frames, bpm, playing } = clock;
  return envelope({ bpm, playing, events }, t0, frames).events;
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

export { recoveryCommand, recoveryParameters, recoverySnapshot, recoveryTransitions } from './recovery-payload.ts';
