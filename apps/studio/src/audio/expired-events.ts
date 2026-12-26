import { mergeEvents, type Project, type Scheduler } from '@wubl/engine';
import type { DeviceEvent, Render } from '@wubl/protocol';
import type { Session } from './sessions.ts';

type Interval = Pick<Render, 'events' | 't0' | 'playing'>;

/** The instrument did not see this interval. Retain at most one release per
 * MIDI key or one panic, and at most a hello's worth of current base edits.
 * Attacks, module commands, automation and audio do not move to a later block. */
export function rememberReceiver(s: Session, scheduler: Scheduler, events: readonly DeviceEvent[]) {
  for (const e of events) {
    if (e.kind === 'panic') s.missedReleases = 'panic';
    if (e.kind === 'off' && s.missedReleases !== 'panic' && Number.isInteger(e.note) && e.note >= 0 && e.note < 128) {
      const keys = s.missedReleases ?? new Set<number>();
      keys.add(e.note);
      s.missedReleases = keys;
    }
    if (e.kind !== 'param' || e.value !== scheduler.baseParam(s.info.instanceId, e.id)) continue;
    const params = s.missedParams ??= new Map();
    if (params.size < 256 || params.has(e.id)) params.set(e.id, e.value);
  }
}

function releases(s: Session, { events, t0 }: Interval): DeviceEvent[] {
  const keys = s.missedReleases;
  if (!keys || events.some(e => e.t === t0 && e.kind === 'panic')) return [];
  if (keys === 'panic') return [{ kind: 'panic', t: t0 }];
  const pending: DeviceEvent[] = [];
  for (const note of keys) {
    if (!events.some(e => e.t === t0 && e.kind === 'off' && e.note === note))
      pending.push({ kind: 'off', note, t: t0 });
  }
  return pending;
}

/** Recheck the base just before sending. A newer edit, a restored preset
 * or automation holding a different value wins over an expired edit. */
export function restoreEdits(s: Session, scheduler: Scheduler, project: Project, render: Interval) {
  const device = s.info.instanceId;
  const pending = releases(s, render);
  if (s.missedParams) for (const [id, value] of s.missedParams) {
    if (value !== scheduler.baseParam(device, id)) continue;
    if (render.events.some(e => e.kind === 'param' && e.id === id)) continue;
    if (render.playing && project.arrangement?.automation?.some(l => l.device === device && l.param === id && l.points.length)) continue;
    pending.push({ kind: 'param', id, value, t: render.t0 });
  }
  return s.info.slot === 0 ? mergeEvents(pending, render.events) : [...pending, ...render.events];
}
