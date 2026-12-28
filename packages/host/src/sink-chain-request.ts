import { isolateStageEvents } from '@wubl/protocol/host';
import type { DeviceRoute } from './device-handle.ts';
import type { ChainBlock, Stage } from './sink-worker-core.ts';
import { record } from './device-payload.ts';
import { validChainInterval } from './worker-protocol.ts';

export interface ChainStageRequest<Handle> {
  handle: Handle;
  events: readonly unknown[];
  slot?: Stage['slot'];
}

interface StageReference {
  channel: string;
}

export function validChainRequest(stages: readonly (ChainStageRequest<unknown> | Stage)[], block: ChainBlock): boolean {
  return stages.length > 0 && Number.isSafeInteger(block.track) && block.track >= 0
    && validChainInterval(block.t0, block.frames) && Number.isFinite(block.bpm) && block.bpm > 0 && typeof block.playing === 'boolean'
    && (block.token === undefined || Number.isSafeInteger(block.token) && block.token > 0)
    && (block.slowAfterMs === undefined || Number.isFinite(block.slowAfterMs) && block.slowAfterMs >= 1 && block.slowAfterMs <= 6000);
}

export function resolveStages<Handle>(
  stages: readonly ChainStageRequest<Handle>[],
  resolve: (handle: Handle) => StageReference | null,
): Stage[] | null {
  const resolved: Stage[] = [];
  for (const stage of stages) {
    const ref = resolve(stage.handle);
    if (!ref?.channel || resolved.some(item => item.channel === ref.channel)) return null;
    const events = stage.events;
    if (!Array.isArray(events)) return null;
    const item: Stage = { channel: ref.channel, events };
    const requestedSlot = stage.slot;
    if (requestedSlot !== undefined) {
      if (!resolved.length) return null;
      const slot = readSlot(requestedSlot);
      if (!slot) return null;
      if (slot.ms !== undefined || (slot.mix ?? 1) < 1) item.slot = slot;
    }
    resolved.push(item);
  }
  return resolved;
}

/** Resolve the entire chain before borrowing any events for the private post.
 * Historical labels and current projections share the same audio profile. */
export function admitStageEvents(stages: readonly Stage[], block: ChainBlock, routes: ReadonlyMap<string, DeviceRoute>) {
  try {
    for (const stage of stages) {
      const route = routes.get(stage.channel);
      if (!route || route.disposed || route.reconnecting) return false;
      stage.events = isolateStageEvents(stage.events, block);
    }
    // Reading another stage's event data can reconfigure an earlier one.
    return stages.every(stage => routes.get(stage.channel)?.ready);
  } catch {
    // Refuse malformed or oversized metadata before opening a mixer lease.
    return false;
  }
}

function readSlot(value: unknown): NonNullable<Stage['slot']> | null {
  const slot = record(value);
  if (!slot || Array.isArray(value)) return null;
  const {ms,mix} = slot;
  if (ms !== undefined && ms !== 'mid' && ms !== 'side') return null;
  if (mix !== undefined && (typeof mix !== 'number' || !Number.isFinite(mix) || mix < 0 || mix > 1)) return null;
  return { ...(ms === undefined ? {} : {ms}), ...(mix === undefined ? {} : {mix}) };
}

export function openMixerRoute(block: ChainBlock, openMixer?: () => number | undefined): ChainBlock | null {
  if (!openMixer || !block.direct) return block;
  const token = openMixer();
  if (token !== undefined && (!Number.isSafeInteger(token) || token <= 0)) return null;
  return token === undefined ? { ...block, direct:false } : { ...block, token };
}
