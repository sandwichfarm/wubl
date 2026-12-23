import { MAX_OFFLINE_BLOCKS, OFFLINE_BLOCK_FRAMES, type Encoding } from '@wubl/protocol';
import type { DeviceDefinition, DeviceProcessor, RenderContext } from './core.ts';

export function acceptsSpans(def: DeviceDefinition): boolean {
  return def.offlineSpans === true && !def.samples && !def.sidechain && !def.reports
    && (def.encodings?.includes('f32') ?? true);
}

interface Configuration {
  readonly blockFrames: number;
  readonly encoding: Encoding;
  readonly effect: boolean;
}

function validInput(raw: unknown, frames: number, effect: boolean) {
  if (!effect) return raw === undefined;
  return raw instanceof Float32Array && raw.length === frames * 2;
}

/** One owned result, with the same DSP call order and sample clock as individual pulls. */
export function renderSpan(proc: DeviceProcessor, m: Record<string, unknown>, out: Float32Array,
  ctx: RenderContext, config: Configuration): void {
  const frames = out.length / 2;
  const block = config.blockFrames;
  if (config.encoding !== 'f32' || block !== OFFLINE_BLOCK_FRAMES || m.offlineBlockFrames !== block
    || !ctx.offline || ctx.recording || m.sidechain !== undefined || !Array.isArray(m.events) || m.events.length
    || frames <= block || frames > MAX_OFFLINE_BLOCKS * block || frames % block
    || !validInput(m.input, frames, config.effect)) throw new Error('invalid offline span');
  for (let at = 0; at < frames; at += block) {
    const start = at * 2;
    const end = (at + block) * 2;
    const input = ctx.input?.subarray(start, end) ?? null;
    proc.render(out.subarray(start, end), 0, block, { ...ctx, frame: ctx.frame + at, input });
  }
}
