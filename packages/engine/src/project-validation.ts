import { validTorusPattern } from '@wubl/device-torus/performance';
import { checkArrangement } from './arrangement.ts';
import { checkAudio } from './audio.ts';
import {
  Field, bus_error, device_error, header_error, routing_error, track_error,
  valid_clip, valid_follow, valid_frozen, valid_return,
} from './generated/engine.js';
import { checkKeymap } from './keymap.ts';
import { validMeter, type Meter } from './meter.ts';
import { PROJECT_FORMAT, type Frozen, type Project, type SceneFollow } from './project.ts';

// A document can come directly from the editor, with undefined, NaN, or
// non-JSON device state. Describe only the fields each Rust rule inspects.
function field(value: unknown): Field {
  switch (typeof value) {
    case 'undefined': return Field.Missing;
    case 'boolean': return Field.Boolean;
    case 'number': return Field.Number;
    case 'string': return Field.Text;
    case 'object': return value === null ? Field.Null : Array.isArray(value) ? Field.Array : Field.Object;
    default: return Field.Other;
  }
}

function fields(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
}

export function numeric(value: unknown): number {
  return typeof value === 'number' ? value : NaN;
}

function count(value: unknown): number {
  if (value === undefined) return 0;
  return Array.isArray(value) ? Math.min(value.length, 0x7fff_ffff) : -1;
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

export function validFollow(value: unknown): value is SceneFollow {
  const follow = fields(value);
  return !!follow && typeof follow.action === 'string' && valid_follow(
    numeric(follow.bars), follow.action, follow.chance === undefined ? undefined : numeric(follow.chance),
  );
}

export function validFrozen(value: unknown): value is Frozen {
  const frozen = fields(value);
  return !!frozen && typeof frozen.sample === 'string' && valid_frozen(frozen.sample.length, numeric(frozen.frames));
}

const isDigest = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

function validPin(value: unknown): boolean {
  const pin = fields(value);
  if (!pin || !isDigest(pin.hash) || (pin.eventId !== undefined && !isDigest(pin.eventId))) return false;
  if (pin.protocol === 'napplet') return pin.projection === 'iframe';
  return pin.protocol === 'flow' && (pin.projection === 'iframe' || pin.projection === 'wasm');
}

function checkDevice(value: unknown, bus: boolean): string | null {
  if (!bus && value == null) return null;
  const device = fields(value);
  const reason = device_error(bus, field(device?.id), field(device?.kind), field(device?.bypass), field(device?.sidechain));
  if (reason) return reason;
  if (device?.pin !== undefined && !validPin(device.pin)) return 'bad module pin';
  if (device?.refusedCopy !== undefined) {
    const refusal = fields(device.refusedCopy);
    if (typeof refusal?.address !== 'string' || typeof refusal.reason !== 'string' || refusal.reason.length > 512) return 'bad module refusal';
  }
  return !bus && device?.keymap !== undefined ? checkKeymap(device.keymap) : null;
}

function checkBuses(returns: unknown, master: unknown): string | null {
  const reason = bus_error(count(returns), count(master));
  if (reason) return reason;
  const buses = list(returns);
  for (let i = 0; i < buses.length; i++) {
    if (!(i in buses)) continue;
    const bus = buses[i];
    const effects = fields(bus)?.effects;
    if (!valid_return(field(bus), count(effects))) return 'bad bus device';
    const chain = list(effects);
    for (let j = 0; j < chain.length; j++) {
      if (!(j in chain)) continue;
      const why = checkDevice(chain[j], true);
      if (why) return why;
    }
  }
  for (const fx of list(master)) {
    const why = checkDevice(fx, true);
    if (why) return why;
  }
  return null;
}

function checkTrack(value: unknown, rows: number): string | null {
  const t: Record<string, unknown> = fields(value) ?? {};
  const editor = t.editor === undefined || typeof t.editor === 'string' ? t.editor : '';
  const shape = track_error(field(value), count(t.slots), rows, editor, field(t.editorLocked));
  if (shape) return shape;
  const route = routing_error(field(t.sends), count(t.effects), field(t.group), field(t.output));
  if (route) return route;
  if (t.frozen !== undefined && !validFrozen(t.frozen)) return 'bad freeze';
  const instrument = checkDevice(t.instrument, false);
  if (instrument) return instrument;
  for (const fx of list(t.effects)) {
    const reason = checkDevice(fx, false);
    if (reason) return reason;
  }
  for (const clip of list(t.slots)) {
    if (clip === null) continue;
    const reason = checkClip(clip);
    if (reason) return reason;
  }
  return null;
}

/** Validate an untrusted file or stored song. Report the first failing field. */
export function checkProject(p: unknown): Project | string {
  const o = fields(p);
  if (!o) return 'not an object';
  if (o.format !== PROJECT_FORMAT) return `unknown format ${String(o.format)}`;
  const bpm = typeof o.bpm === 'number' ? o.bpm : undefined;
  const rows = count(o.scenes);
  const reason = header_error(bpm, count(o.tracks), rows, field(o.masterVolume))
    ?? checkArrangement(o.arrangement) ?? checkBuses(o.returns, o.masterEffects);
  if (reason) return reason;
  for (const scene of list(o.scenes)) {
    const follow = fields(scene)?.follow;
    if (follow !== undefined && !validFollow(follow)) return 'bad scene follow';
  }
  for (const track of list(o.tracks)) {
    const why = checkTrack(track, rows);
    if (why) return why;
  }
  return p as Project;
}

/** Validate a clip wherever it is stored. Keep arbitrary note payloads local. */
export function checkClip(value: unknown): string | null {
  const c = fields(value);
  if (!c || !valid_clip(numeric(c.lengthTicks), field(c.notes))) return 'bad clip';
  if (c.meter !== undefined && !validMeter({ ...(c.meter as Meter), bar: 1 })) return 'bad clip meter';
  if (c.torus !== undefined && !validTorusPattern(c.torus, c.lengthTicks as number)) return 'bad Torus performance';
  if (c.audio !== undefined) {
    const reason = checkAudio(c.audio);
    if (reason) return reason;
  }
  const notes = c.notes as Record<string, unknown>[];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (typeof n !== 'object' || n === null) return 'bad note';
    if (n.fx !== undefined && !Array.isArray(n.fx)) return 'bad note fx';
  }
  return null;
}
