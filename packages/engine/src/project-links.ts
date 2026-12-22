import { mixStrip, type Arrangement, type AutoLane } from './arrangement.ts';
import { automation_mask, invalid_outputs } from './generated/project.js';
import type { DeviceRef, Project, Track } from './project.ts';

/** Use the last track carrying each id for group lookups, as in old files. */
export function normalizeOutputs(tracks: readonly Track[]): Track[] {
  if (!tracks.some(t => t.output !== undefined)) return tracks.slice();
  const byId = new Map<string, number>();
  tracks.forEach((track, i) => byId.set(track.id, i));
  const targets = new Int32Array(tracks.length);
  const owners = new Uint32Array(tracks.length);
  const groups = new Uint8Array(tracks.length);
  tracks.forEach((track, i) => {
    targets[i] = track.output === undefined ? -1 : byId.get(track.output) ?? -2;
    owners[i] = byId.get(track.id)!;
    groups[i] = track.group ? 1 : 0;
  });
  const invalid = invalid_outputs(targets, owners, groups);
  return tracks.map((track, i) => {
    if (!invalid[i]) return track;
    const { output: _drop, ...rest } = track;
    return rest;
  });
}

// Keep exact JS id equality, including UTF-16 code units that cannot be
// represented by Rust strings. Zero is reserved for an absent strip or send.
type Intern = (id: string) => number;

function deviceIds(p: Project, intern: Intern): number[] {
  const ids: number[] = [];
  const add = (d: DeviceRef | null) => { if (d?.id) ids.push(intern(d.id)); };
  const chain = (effects?: readonly DeviceRef[]) => { if (Array.isArray(effects)) effects.forEach(add); };
  for (const track of p.tracks) {
    add(track?.instrument);
    chain(track?.effects);
  }
  if (Array.isArray(p.returns)) for (const bus of p.returns) chain(bus?.effects);
  chain(p.masterEffects);
  return ids;
}

function laneIds(lanes: readonly AutoLane[], intern: Intern): Uint32Array {
  const ids = new Uint32Array(lanes.length * 3);
  lanes.forEach(({ device, param }, i) => {
    ids[3 * i] = intern(device);
    const strip = mixStrip(device);
    if (strip === null) return;
    if (param.startsWith('send:')) ids[3 * i + 2] = intern(param.slice(5));
    else if (param !== 'volume' && param !== 'pan') return;
    ids[3 * i + 1] = intern(strip);
  });
  return ids;
}

/** Automation targets are resolved against the original chains before defaults. */
export function dropOrphanAutomation(a: Arrangement, p: Project): Arrangement {
  if (!a.automation) return a;
  const ids = new Map<string, number>();
  const intern = (id: string) => {
    const found = ids.get(id);
    if (found !== undefined) return found;
    const key = ids.size + 1;
    ids.set(id, key);
    return key;
  };
  const strips = (items: readonly { id: string }[]) => items.flatMap(t => t?.id ? [intern(t.id)] : []);
  // Register all sources before resolving lanes, so their handles are dense.
  const devices = deviceIds(p, intern);
  const tracks = strips(p.tracks);
  const returns = strips(Array.isArray(p.returns) ? p.returns : []);
  const keep = automation_mask(devices, tracks, returns, laneIds(a.automation, intern));
  const { automation: lanes, ...rest } = a;
  const automation = lanes.filter((_, i) => keep[i]);
  return automation.length ? { ...rest, automation } : rest;
}
