import type { ChainBlock, Stage } from './sink-worker-core.ts';

export interface ChainStageRequest<Handle> {
  handle: Handle;
  events: readonly unknown[];
}

interface StageReference {
  sink: number;
  channel: string;
}

export function validChainRequest(stages: readonly ChainStageRequest<unknown>[], block: ChainBlock): boolean {
  return stages.length > 0 && Number.isSafeInteger(block.track) && block.track >= 0
    && Number.isSafeInteger(block.t0) && block.t0 >= 0 && Number.isInteger(block.frames) && block.frames >= 1 && block.frames <= 8192
    && Number.isFinite(block.bpm) && block.bpm > 0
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
    if (!ref || !Array.isArray(stage.events) || resolved.some(item => item.channel === ref.channel)) return null;
    resolved.push({ sink:ref.sink, channel:ref.channel, events:stage.events });
  }
  return resolved;
}

export function openMixerRoute(block: ChainBlock, openMixer?: () => number | undefined): ChainBlock | null {
  if (!openMixer || !block.direct) return block;
  const token = openMixer();
  if (token !== undefined && (!Number.isSafeInteger(token) || token <= 0)) return null;
  return token === undefined ? { ...block, direct:false } : { ...block, token };
}
