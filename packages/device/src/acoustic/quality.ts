/**
 * QUALITY tiers (LI-001 §16.1) and the parameters every living instrument shares (§5.2, §5.3, §11.11).
 *
 * QUALITY changes how much acoustic detail is computed (modes, partials, ensemble players,
 * oversampling) and nothing else: never identity, articulation, timing or a performer's decision. Make
 * every decision first, from the full model; then let the tier pick how many of the (importance-
 * ordered) components to render.
 */
import type { NoteFxSpec, ParamSpec } from '@wubl/protocol';
import { PERFORMER_MODES, type PerformerMode } from './report.ts';

export type QualityTier = 'SKETCH' | 'PLAY' | 'RENDER';
export const QUALITY_TIERS: readonly QualityTier[] = ['SKETCH', 'PLAY', 'RENDER'];

/** The tier for a QUALITY parameter value (0, 1, 2; anything else is clamped and rounded). */
export function qualityTier(value: number): QualityTier {
  const i = Number.isFinite(value) ? Math.round(Math.max(0, Math.min(2, value))) : 1;
  return QUALITY_TIERS[i]!;
}

/** Pick an amount of detail by tier: `qualityDetail('PLAY', { sketch: 8, play: 24, render: 64 })`. */
export function qualityDetail(tier: QualityTier, levels: { readonly sketch: number; readonly play: number; readonly render: number }): number {
  return tier === 'SKETCH' ? levels.sketch : tier === 'RENDER' ? levels.render : levels.play;
}

/** The performer mode for a parameter value (0 FREE, 1 ASSIST, 2 HUMAN). */
export function performerMode(value: number): PerformerMode {
  const i = Number.isFinite(value) ? Math.round(Math.max(0, Math.min(2, value))) : 0;
  return PERFORMER_MODES[i]!;
}

/** QUALITY on the ADVANCED page (§5.3). Default PLAY. */
export const QUALITY_PARAM: ParamSpec = { id: 'quality', name: 'QUALITY', min: 0, max: 2, default: 1, step: 1, options: ['SKETCH', 'PLAY', 'RENDER'] };
/** IDENTITY on the ADVANCED page (§3.5, §5.3): which physical instrument of the model. */
export const IDENTITY_PARAM: ParamSpec = { id: 'identity', name: 'IDENTITY', min: 0, max: 9999, default: 42, step: 1 };
/** AGE on the ADVANCED page (§5.3): wear and material, per family. */
export const AGE_PARAM: ParamSpec = { id: 'age', name: 'AGE', min: 0, max: 100, default: 20, unit: '%' };
/** The performer mode (§11.11, §13.2). Default FREE: everything written is played. */
export const PERFORMER_PARAM: ParamSpec = { id: 'performer', name: 'PLAYER', min: 0, max: 2, default: 0, step: 1, options: ['FREE', 'ASSIST', 'HUMAN'] };

/** The shared RECORDING page (§5.2), as parameters 0–100. */
export const RECORDING_PARAMS: readonly ParamSpec[] = [
  { id: 'distance', name: 'DISTANCE', min: 0, max: 100, default: 30, unit: '%' },
  { id: 'position', name: 'POSITION', min: 0, max: 100, default: 50, unit: '%' },
  { id: 'width', name: 'WIDTH', min: 0, max: 100, default: 50, unit: '%' },
  { id: 'air', name: 'AIR', min: 0, max: 100, default: 25, unit: '%' },
];

/**
 * An explicit variation seed per note (§6.2 `variationSeed`, §15.1) over the current protocol's per-note
 * fx: 0 means "derive it" (`StableVariation`); any other value fixes this note's variation.
 */
export const VARIATION_FX: NoteFxSpec = { id: 'var', name: 'VAR', min: 0, max: 9999, default: 0, step: 1 };
