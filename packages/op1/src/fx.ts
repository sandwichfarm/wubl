import { Smoother, clamp, type DeviceDefinition, type DeviceProcessor, type ParamSpec, type RenderContext } from '@wubl/device';
import { meterSpan } from './meter.ts';

/** The wet side of an OP-1 effect: reads ctx.input, writes the wet signal to `wet` (same layout as out). */
export interface FxCore {
  param(id: string, v: number): void;
  wet(wet: Float32Array, input: Float32Array, offset: number, frames: number, ctx: RenderContext): void;
  panic?(): void;
}

export interface FxSpec {
  name: string;
  color?: string;
  /** Q W E R params of the OP-1 page. */
  params: readonly ParamSpec[];
  /** The page's param ids, Q W E R. */
  t1: readonly [string, string, string, string];
  /** The OP-1 page's own mix param, if it has one. Without it a MIX param is added on a second page. */
  mix?: string;
  surface: { w: number; h: number };
  create(sr: number, blockFrames: number): FxCore;
}

export const MIX_PARAM: ParamSpec = { id: 'mix', name: 'MIX', min: 0, max: 99, default: 99, step: 1 };

/**
 * Build an effect module. The wrapper owns the dry/wet blend (smoothed), so
 * MIX = 0 always passes the input unchanged, and feeds the surface's meter.
 */
export function defineFx(spec: FxSpec): DeviceDefinition {
  const mixId = spec.mix ?? 'mix';
  const params = spec.mix ? spec.params : [...spec.params, MIX_PARAM];
  const mixSpec = params.find((p) => p.id === mixId)!;
  return {
    name: spec.name,
    role: 'effect',
    color: spec.color ?? '#F0402A',
    params,
    pages: spec.mix ? [{ name: spec.name.toUpperCase(), params: [...spec.t1] }] : [{ name: spec.name.toUpperCase(), params: [...spec.t1] }, { name: 'MIX', params: ['mix'] }],
    surface: spec.surface,
    create({ sampleRate, blockFrames }): DeviceProcessor {
      const core = spec.create(sampleRate, blockFrames);
      const wet = new Float32Array(Math.max(blockFrames, 4096) * 2);
      const zeros = new Float32Array(wet.length);
      const mix = new Smoother(mixSpec.default / mixSpec.max, 15, sampleRate);
      let started = false;
      return {
        param(id, v) {
          if (id === mixId) { const m = clamp(v / mixSpec.max, 0, 1); if (!started) mix.value = m; mix.target = m; }
          if (id !== 'mix' || spec.mix) core.param(id, v);
        },
        panic() { core.panic?.(); },
        render(out, offset, frames, ctx) {
          started = true;
          const input = ctx.input ?? zeros;
          wet.fill(0, offset * 2, (offset + frames) * 2);
          core.wet(wet, input, offset, frames, ctx);
          for (let i = offset; i < offset + frames; i++) {
            let m = mix.next();
            if (Math.abs(m - mix.target) < 1e-5) { m = mix.target; mix.value = m; } // land exactly: MIX 0 is bit-exact dry
            const j = i * 2;
            const xl = input[j]!; const xr = input[j + 1]!;
            out[j] = xl + m * (wet[j]! - xl);
            out[j + 1] = xr + m * (wet[j + 1]! - xr);
          }
          meterSpan(out, offset, frames, sampleRate);
        },
      };
    },
  };
}
