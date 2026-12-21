import type { Bus, Clip, Project, Track } from '@wubl/engine';
import type { Store } from './state.svelte.ts';

export const RENDER_REASON = 'The live modules are rendering. Try again when the render ends.';

/** Only the renderer knows when it has the live modules, including for agent calls without an export job. */
export function watchRender(store: Store): void {
  store.studio.onRender = progress => {
    store.liveRender = progress !== null;
    store.renderPercent = Math.round((progress ?? 0) * 100);
    if (progress === null) {
      store.renderEdited = false;
      if (store.status === RENDER_REASON) store.status = '';
    }
  };
}

// Project edits are immutable. Skip shared subtrees and ignore labels, colours, view choices and the brief.
function clipChanged(a: Clip | null, b: Clip | null): boolean {
  if (!a || !b || a === b) return a !== b;
  return a.notes !== b.notes || a.audio !== b.audio || a.lengthTicks !== b.lengthTicks
    || a.meter !== b.meter || a.torus !== b.torus;
}

const mixKeys = ['id', 'effects', 'volume', 'pan', 'mute', 'solo', 'hpf', 'lpf', 'width'] as const;
const trackKeys = [...mixKeys, 'instrument', 'sends', 'output', 'group', 'frozen'] as const;

function trackChanged(a: Track, b: Track): boolean {
  if (a === b) return false;
  return trackKeys.some(key => a[key] !== b[key]) || a.slots.length !== b.slots.length
    || a.slots.some((clip, i) => clipChanged(clip, b.slots[i] ?? null));
}

function returnsChanged(a: readonly Bus[] = [], b: readonly Bus[] = []): boolean {
  return a !== b && (a.length !== b.length || a.some((bus, i) => mixKeys.some(key => bus[key] !== b[i]![key])));
}

export function soundChanged(a: Project, b: Project): boolean {
  return a.bpm !== b.bpm || a.swing !== b.swing || a.masterVolume !== b.masterVolume
    || returnsChanged(a.returns, b.returns) || a.masterEffects !== b.masterEffects
    || a.arrangement?.lanes !== b.arrangement?.lanes || a.arrangement?.tempo !== b.arrangement?.tempo
    || a.arrangement?.automation !== b.arrangement?.automation || a.arrangement?.meter !== b.arrangement?.meter
    || a.tracks.length !== b.tracks.length || a.tracks.some((t, i) => trackChanged(t, b.tracks[i]!))
    || a.scenes.some((scene, i) => scene.follow !== b.scenes[i]?.follow);
}
