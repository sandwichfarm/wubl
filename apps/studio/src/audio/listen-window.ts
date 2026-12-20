import { mixRamp, type RoutingGains, type Scheduler } from '@wubl/engine';
import { BLOCK, type AudioEvent } from './backend.ts';

export interface ListeningWindow {
  id: number;
  track: number | null;
  start: number;
  received: number;
  frame: number | null;
  songTick: number | null;
  pcm: Float32Array;
  allowGaps: boolean;
  missingFrames: number;
  gains: Map<number, [number, number, number, number]>;
  finish: (error?: string) => void;
}

/** Assemble consecutive, covered mixer frames and apply the matching track gains. */
export function appendListenBlock(capture: ListeningWindow, m: Extract<AudioEvent, { t: 'listen' }>,
  scheduler: Pick<Scheduler, 'songTickAtFrame'>, routing: RoutingGains) {
  const missingFrames = m.missingFrames ?? 0;
  if (!Number.isSafeInteger(missingFrames) || missingFrames < 0 || missingFrames > BLOCK) {
    capture.finish('The audio stream returned invalid coverage information. Open a new listening window.');
    return;
  }
  if (capture.frame === null) {
    capture.frame = m.frame;
    capture.songTick = scheduler.songTickAtFrame(m.frame);
  }
  if (m.frame !== capture.frame + capture.received || m.data.length !== BLOCK * 2) {
    capture.finish('The audio stream was interrupted. Open a new listening window.');
    return;
  }
  const offset = capture.received * 2;
  const capturedFrames = Math.min(BLOCK, Math.max(0, (capture.pcm.length - offset) / 2));
  const capturedMissing = Math.min(missingFrames, capturedFrames);
  if (capturedMissing > 0 && !capture.allowGaps) {
    capture.finish('The audio stream was interrupted by a missing block. Open a new listening window.');
    return;
  }
  if (m.raw && capture.track !== null) {
    const i = capture.track * 2;
    const gl = routing.rings[i] ?? 0;
    const gr = routing.rings[i + 1] ?? 0;
    const gains = capture.gains.get(m.frame) ?? [gl, gr, gl, gr] as const;
    // Mix straight into the final buffer. A partial tail must still use
    // the slope of a full ramp, so only that tail needs a temporary block.
    if (capturedFrames === BLOCK) mixRamp(capture.pcm, capture.received, m.data, 0, BLOCK, ...gains);
    else {
      const tail = new Float32Array(BLOCK * 2);
      mixRamp(tail, 0, m.data, 0, BLOCK, ...gains);
      capture.pcm.set(tail.subarray(0, capturedFrames * 2), offset);
    }
  } else capture.pcm.set(capturedFrames === BLOCK ? m.data : m.data.subarray(0, capturedFrames * 2), offset);
  capture.missingFrames += capturedMissing;
  capture.received += BLOCK;
  for (const frame of capture.gains.keys()) {
    if (frame > m.frame) break;
    capture.gains.delete(frame);
  }
  if (capture.received * 2 >= capture.pcm.length) capture.finish();
}
