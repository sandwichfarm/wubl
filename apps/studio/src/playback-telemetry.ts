import { chainCapacity, chainEffects, chainName, isBus } from '@wubl/engine';
import type { Store } from './state.svelte.ts';

/** Publish engine state on its existing subscription, throttling meters without delaying controls. */
export function connectPlaybackTelemetry(store: Store, nativeInputs: (count: number) => void): void {
    let nextMeters = 0;
    store.studio.subscribe(() => {
      store.audioError = store.studio.audioError;
      store.audioRestarting = store.studio.audioRestarting;
      store.audioOutput = store.studio.output;
      if (store.studio.audio.native) nativeInputs(store.studio.midiInputs);
      const now = performance.now();
      // Carry the fractional frame forward. Dropping whole telemetry intervals undershoots 30 and 15 fps.
      // Arm/disarm state is immediate. The input bar and dB readout can
      // share the meter cadence while capture keeps its own audio clock.
      if (now >= nextMeters || store.live !== store.studio.live) store.liveLevel = store.studio.liveLevel;
      if (now >= nextMeters) {
        store.meters = store.studio.meters;
        const interval = 1000 / (store.performance?.fps ?? 60);
        nextMeters = Math.max(now, nextMeters + interval);
      }
      store.devices = store.studio.deviceSnapshot(store.devices);
      store.reportsSeq = store.studio.reports.seq;
      store.lockedHorizon = store.studio.horizonLock;
      store.horizon = store.lockedHorizon ?? store.studio.horizonMs;
      store.liveMs = store.studio.liveLatencyMs;
      store.xruns = store.studio.xruns;
      store.flowPerSec = store.studio.flowPerSec;
      store.live = store.studio.live;
      store.liveError = store.studio.liveError;
      store.liveErrorName = store.studio.liveErrorName;
      // The input went away (an error, released) mid-take: keep what arrived.
      if (store.take && store.live !== 'on') void store.stopTake(true);
    });
}

export interface LoadProjection { readonly tag: string; readonly detail: string }

/** A projection is advisory and only applies to an additional module. */
export function playbackProjection(store: Store, kind: string): LoadProjection {
  if (!store.performance?.active || !store.audioRunning) return { tag: 'LOAD —', detail: 'Start audio to estimate playback load' };
  if (store.performance.calibration !== 'ready') return { tag: 'LOAD —', detail: store.performance.calibration === 'pending'
    ? 'Calibrating playback load' : 'Load estimate unavailable' };
  const basis = store.studio.projectedLoadBasis(kind);
  if (!basis) return { tag: 'LOAD —', detail: 'Load estimate unavailable' };
  const load = store.studio.projectedLoad(kind);
  if (!Number.isFinite(load) || load < 0) return { tag: 'LOAD —', detail: 'Load estimate unavailable' };
  const percent = Math.round(load * 100);
  return { tag: `→ ${percent}%`, detail: `Estimated load after adding ${kind} is ${percent}%${basis === 'poly-reference' ? ' (poly reference)' : ''}` };
}

/** Describe the actual destination and whether placing this module adds or replaces one. */
export function modulePlacement(store: Store, role: 'instrument' | 'effect') {
  const chain = role === 'instrument' ? store.track : store.chain;
  const track = isBus(chain) ? undefined : store.project.tracks[chain];
  const replacement = role === 'instrument' ? !!track?.instrument : (chainEffects(store.project, chain)?.length ?? 0) >= chainCapacity(chain);
  return { target: chainName(store.project, chain), replacement, frozen: !!track?.frozen };
}

/** Explain projected load without presenting an idle or uncalibrated estimate as a measurement. */
export function playbackLoadHint(store: Store, kind: string): string {
  return playbackProjection(store, kind).detail;
}

/** The one-module estimate cannot represent replacing an existing instrument or insert. */
export function moduleLoadHint(store: Store, kind: string, role: 'instrument' | 'effect', includeValue = true, placement = modulePlacement(store, role)) {
  if (placement.frozen) return { tag: 'FROZEN', detail: `Unfreeze ${placement.target} before adding a module` };
  if (!placement.replacement) {
    if (includeValue || !store.performance?.active || !store.audioRunning || store.performance.calibration !== 'ready') return playbackProjection(store, kind);
    const basis = store.studio.projectedLoadBasis(kind);
    if (!basis) return { tag: 'LOAD —', detail: 'Load estimate unavailable' };
    return { tag: 'LOAD —', detail: `Focus or hover to estimate load after adding ${kind}${basis === 'poly-reference' ? ' (poly reference)' : ''}` };
  }
  const basis = store.performance?.active && store.audioRunning && store.performance.calibration === 'ready'
    ? store.studio.projectedLoadBasis(kind) : null;
  const reference = basis === 'poly-reference' ? ' An additional-module estimate uses (poly reference).' : '';
  return { tag: 'REPLACE', detail: `Load after replacement cannot be estimated.${reference}` };
}
