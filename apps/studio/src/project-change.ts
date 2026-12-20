import { returnsOf, type DeviceRef, type Project, type Track } from '@wubl/engine';

function sameDevice(a: DeviceRef | null, b: DeviceRef | null): boolean {
  return a === b || (a !== null && b !== null && a.id === b.id && a.kind === b.kind);
}

function sameEffects(a?: readonly DeviceRef[], b?: readonly DeviceRef[]): boolean {
  if (a === b) return true;
  if (!a || !b) return !a?.length && !b?.length;
  return a.length === b.length && a.every((device, i) => sameDevice(device, b[i]!));
}

function sameChain(a: Track, b: Track): boolean {
  if (a === b) return true;
  if (a.frozen || b.frozen) return !!a.frozen && !!b.frozen;
  return sameDevice(a.instrument, b.instrument) && sameEffects(a.effects, b.effects);
}

/** Mounts are addressed by chain and slot. Updating a parameter or a clip keeps the same mount. */
export function devicesChanged(a: Project, b: Project): boolean {
  if (a.tracks !== b.tracks && (a.tracks.length !== b.tracks.length || a.tracks.some((t, i) => !sameChain(t, b.tracks[i]!)))) return true;
  if (!sameEffects(a.masterEffects, b.masterEffects)) return true;
  if (a.returns === b.returns) return false;
  const before = returnsOf(a), after = returnsOf(b);
  return before.length !== after.length || before.some((bus, i) => !sameEffects(bus.effects, after[i]!.effects));
}

/** Project data is immutable. New track properties conservatively invalidate the mix. */
function onlySlotsChanged(a: Track, b: Track): boolean {
  if (a === b) return true;
  for (const key of Object.keys(a) as (keyof Track)[]) {
    if (key !== 'slots' && a[key] !== b[key]) return false;
  }
  for (const key of Object.keys(b)) if (!(key in a)) return false;
  return true;
}

/** Automation can make an otherwise direct strip part of the bus graph. */
export function sameMix(a: Project, b: Project): boolean {
  if (a.returns !== b.returns || a.masterEffects !== b.masterEffects || a.masterVolume !== b.masterVolume ||
      a.arrangement?.automation !== b.arrangement?.automation) return false;
  return a.tracks === b.tracks || (a.tracks.length === b.tracks.length && a.tracks.every((t, i) => onlySlotsChanged(t, b.tracks[i]!)));
}

/** Positions stay unchanged for most edits. Build a remap only after an insert, move or deletion. */
export function trackRemap(a: readonly Track[], b: readonly Track[]): number[] | null {
  if (a === b) return null;
  // Imports can contain duplicate IDs. Match the first old track, as findIndex did.
  const positions = new Map<string, number>();
  a.forEach((t, i) => { if (!positions.has(t.id)) positions.set(t.id, i); });
  if (a.length === b.length && b.every((t, i) => positions.get(t.id) === i)) return null;
  return b.map(t => positions.get(t.id) ?? -1);
}

/** A pure move keeps each entire immutable track, including its devices and
 * sidechain identity. Copies, removals and ambiguous imports need normal reconciliation. */
export function movedTracks(before: readonly Track[], after: readonly Track[]): number[] | null {
  if (before.length !== after.length || before.every((t, i) => t.id === after[i]?.id)) return null;
  const from = trackRemap(before, after);
  if (!from || new Set(from).size !== before.length || after.some((t, i) => before[from[i]!] !== t)) return null;
  return from;
}

/** A scene replaced in place by a new object (for example a rename) retains its row. */
export function sceneRemap(a: Project['scenes'], b: Project['scenes']): number[] | null {
  if (a === b) return null;
  const to = a.map((scene, row) => {
    const index = b.indexOf(scene);
    if (index >= 0) return index;
    const replacement = b[row];
    return replacement && !a.includes(replacement) ? row : -1;
  });
  return to.some((index, row) => index !== row) ? to : null;
}
