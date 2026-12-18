/** Shared by the tool files: the tool shape and input checks. Numbers the musician sees start at 1. */
import { MAX_TRACKS, meterMap, PPQ, SCENES, TRACK_FX, type Project } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';

export interface JsonSchema { readonly type: 'object'; readonly properties: Record<string, unknown>; readonly required?: readonly string[]; readonly additionalProperties?: boolean }

export interface AgentTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
  /** Only reads the session. */
  readonly readOnly?: boolean;
  /** Runs code the studio didn't ship (sandboxed and quarantined, but still worth a human's yes). */
  readonly consequential?: boolean;
  run(store: Store, input: Record<string, unknown>): Promise<unknown> | unknown;
}

/** Something a tool hands the model beside its JSON: a picture (a spectrogram) or a sound (a render). Base64. */
export interface Media { readonly type: 'image' | 'audio'; readonly mime: string; readonly data: string; readonly caption?: string }
const MEDIA = Symbol('media');
/** Attach media to a tool's result. It never enters the JSON (symbol keys don't serialise); runTool lifts it out. */
export function attach<T extends object>(result: T, media: readonly Media[]): T {
  if (media.length) Object.defineProperty(result, MEDIA, { value: media, enumerable: false });
  return result;
}
export const mediaOf = (result: unknown): readonly Media[] | undefined =>
  result && typeof result === 'object' ? (result as Record<symbol, readonly Media[] | undefined>)[MEDIA] : undefined;

/** A dry run's answer: thrown so the transaction rolls back, then returned as the result (runTool). */
export class DryRun extends Error { constructor(readonly result: unknown) { super('dry run'); } }

/**
 * A dry run in progress (batch_edit dry_run). The project is rolled back afterwards, but the running studio is not
 * part of the project: actions that change it (freeze renders and unloads modules) only check while this is on.
 */
let dryDepth = 0;
const dryFrozen = new Set<number>();
export const dry = {
  get active(): boolean { return dryDepth > 0; },
  /** Tracks a dry run has "frozen" so far, so a later flatten in the same dry run checks out. */
  frozen: dryFrozen,
  async run<T>(fn: () => Promise<T>): Promise<T> {
    dryDepth++;
    try { return await fn(); } finally { if (--dryDepth === 0) dryFrozen.clear(); }
  },
};

/** A tool's input was wrong: the message goes back to the agent so it can fix the call. */
export class ToolError extends Error {}

export const obj = (properties: Record<string, unknown>, required: string[] = []): JsonSchema => ({ type: 'object', properties, required, additionalProperties: false });
export const intIn = (v: unknown, lo: number, hi: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new ToolError(`${what} must be a whole number from ${lo} to ${hi}`);
  return v;
};
export const numIn = (v: unknown, lo: number, hi: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new ToolError(`${what} must be a number from ${lo} to ${hi}`);
  return v;
};
export const str = (v: unknown, what: string, max = 200_000): string => {
  if (typeof v !== 'string' || !v.trim()) throw new ToolError(`${what} must be a non-empty string`);
  if (v.length > max) throw new ToolError(`${what} is too long (${v.length} > ${max} characters)`);
  return v;
};
export const opt = <T>(v: unknown, f: (v: unknown) => T): T | undefined => (v === undefined || v === null ? undefined : f(v));
/** The project the running tool works on (bound by runTool; tracks may come and go inside one call). */
let current: (() => Project) | null = null;
export function bindProject(fn: (() => Project) | null): void { current = fn; }
/** Tracks in the project the tool works on (the capacity when none is bound). */
/** The highest chain slot: 0 is the instrument, 1.. the effects (tracks and buses hold the same number). */
export const MAX_CHAIN = TRACK_FX;
export const trackCount = (): number => current?.().tracks.length ?? MAX_TRACKS;
export const track0 = (v: unknown) => intIn(v, 1, trackCount(), 'track') - 1;
export const slot0 = (v: unknown) => intIn(v, 1, SCENES, 'slot') - 1;
export const beats = (ticks: number) => Math.round((ticks / PPQ) * 1000) / 1000;

export const bool = (v: unknown, what: string): boolean => { if (typeof v !== 'boolean') throw new ToolError(`${what} must be true or false`); return v; };
export const oneOf = <T extends string>(v: unknown, list: readonly T[], what: string): T => {
  if (typeof v !== 'string' || !list.includes(v as T)) throw new ToolError(`${what} must be one of ${list.join(', ')}`);
  return v as T;
};
/** Song position in bars (1 = the start, fractions allowed) → ticks. */
export const songMeter = () => meterMap(current?.().arrangement?.meter);
export const barTicks = (v: unknown, what = 'bar'): number => songMeter().tick(numIn(v, 1, 10_000, what));
export const toBar = (ticks: number): number => Math.round(songMeter().bar(ticks) * 1000) / 1000;
export const barSpan = (from: number, ticks: number): number => songMeter().bar(from + ticks) - songMeter().bar(from);
export const spanTicks = (from: number, bars: number): number => songMeter().tick(songMeter().bar(from) + bars) - from;
