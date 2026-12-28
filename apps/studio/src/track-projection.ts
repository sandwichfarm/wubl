import { MAX_TRACKS, type DeviceRef, type Track } from '@wubl/engine';
import { trackIsEmpty } from './edit.ts';
import type { Store } from './state.svelte.ts';

/** Duplication preserves a freeze, bypass flags and each live module's implementation. */
function liveModules(track: Track): DeviceRef[] {
  if (track.frozen) return [];
  const modules = track.effects.filter(fx => !fx.bypass);
  if (track.instrument) modules.unshift(track.instrument);
  return modules;
}

/** Add only the incremental cost of each module to one shared live snapshot. */
export function duplicateProjection(store: Store, index: number) {
  const { project, studio } = store;
  const { active, calibration, load } = studio.performanceReport;
  const available = project.tracks.length < MAX_TRACKS ||
    project.tracks.some((_, i) => i !== index && trackIsEmpty(project, i));
  const modules = liveModules(project.tracks[index]!);
  const base = { track: index + 1, active, calibration, available, modules: modules.length };
  const unknown = { ...base, projected_load: null, projection_basis: null };
  if (!available || !active || calibration !== 'ready' || !Number.isFinite(load) || load < 0) return unknown;
  let total = load;
  let reference = false;
  for (const { kind, pin } of modules) {
    const basis = studio.projectedLoadBasis(kind, pin ?? null);
    if (!basis) return unknown;
    if (basis === 'poly-reference') reference = true;
    const cost = studio.projectedLoad(kind, pin ?? null) - load;
    if (!Number.isFinite(cost) || cost < 0) return unknown;
    total += cost;
  }
  return { ...base, projected_load: total,
    projection_basis: modules.length === 0 ? 'no-live-modules' : reference ? 'poly-reference' : 'measured-kind' };
}

export function duplicateHint(store: Store, index: number): string {
  const { available, projected_load, projection_basis } = duplicateProjection(store, index);
  if (!available) return 'No free track';
  if (projected_load === null) return '⌥-drag';
  const reference = projection_basis === 'poly-reference' ? ' (Poly)' : '';
  return `≈${Math.round(projected_load * 100)}% LOAD${reference} · ⌥-drag`;
}

export function emptyTrackHint(store: Store): string {
  const intro = 'Add an empty track. It adds no instrument DSP until an instrument is added.';
  const report = store.performance;
  if (!store.audioRunning || !report?.active || report.calibration !== 'ready' || !Number.isFinite(report.load)) return intro;
  return `${intro} Current load is about ${Math.round(report.load * 100)}%. ${store.project.tracks.length} of ${MAX_TRACKS} tracks used.`;
}
