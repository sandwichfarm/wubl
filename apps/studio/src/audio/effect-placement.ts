import { allChains, type DeviceRef, type Project } from '@wubl/engine';
import { sameSource } from '../module-kind.ts';
import { workerEligible } from './module-source.ts';

// Only independently reviewed, active inserts count towards the worker threshold.
const MIN_ELIGIBLE = 32;
const MAX_WORKERS = 4;

interface Processor {
  readonly ref: DeviceRef;
  readonly track: number;
  readonly slot: number;
}

/** Project order is independent of the order in which the sources resolve. */
export function wantedProcessors(project: Project): Map<string, Processor> {
  const wanted = new Map<string, Processor>();
  for (const { chain: track, instrument, effects } of allChains(project)) {
    if (instrument) wanted.set(instrument.id, { ref: instrument, track, slot: 0 });
    effects.forEach((ref, i) => wanted.set(ref.id, { ref, track, slot: i + 1 }));
  }
  return wanted;
}

/** Placement only requests a route. The host checks the exact admitted artifact
 * independently. Never change the placement of an existing device. */
export class EffectPlacement {
  private readonly held = new Set<string>();
  private readonly selected = new Map<string, DeviceRef>();

  constructor(private readonly minimum = MIN_ELIGIBLE) {}

  sync(wanted: ReadonlyMap<string, Processor>, project: Project, buses: readonly number[]) {
    this.selected.clear();
    if (wanted.size < this.minimum) return;
    const eligible: DeviceRef[] = [];
    for (const { ref, track, slot } of wanted.values()) {
      if (!slot || ref.bypass || !workerEligible(ref)) continue;
      const source = project.tracks[track];
      if (source && !source.group ? source.instrument : buses.includes(track)) eligible.push(ref);
    }
    this.plan(eligible);
  }

  private plan(eligible: readonly DeviceRef[]) {
    if (eligible.length < this.minimum) return;
    // Include pending launches and keep their charge until actual teardown.
    for (let k = 0; k < MAX_WORKERS && this.selected.size + this.held.size < MAX_WORKERS; k++) {
      const ref = eligible[Math.floor(k * eligible.length / MAX_WORKERS)]!;
      if (!this.held.has(ref.id)) this.selected.set(ref.id, ref);
    }
  }

  reserve(ref: DeviceRef): 'worker' | undefined {
    const elected = this.selected.get(ref.id);
    if (!elected || !sameSource(ref, elected)) return;
    this.selected.delete(ref.id);
    this.held.add(ref.id);
    return 'worker';
  }

  release(id: string) {
    this.held.delete(id);
  }
}
