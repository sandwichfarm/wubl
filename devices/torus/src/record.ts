import type { TorusAction, TorusScene, TorusSnapshot } from './performance.ts';

const motion = new Set(['pitch', 'yaw', 'roll', 'vy', 'vp', 'zoom', 'gx', 'gy', 'gz']);

/** Compare explicit edits only. Falling through a triangle is a consequence
 * of an event and must never be written back into the clip as another edit. */
export function changesBetween(before: TorusSnapshot, after: TorusSnapshot, moved: boolean): TorusAction[] {
  const changes: TorusAction[] = [];
  if (moved || (Object.keys(after.scene) as (keyof TorusScene)[]).some(k =>
    !motion.has(k) && after.scene[k] !== before.scene[k])) changes.push({ action: 'scene', scene: after.scene });
  for (const body of before.bodies) {
    if (!after.bodies.some(b => b.slot === body.slot)) changes.push({ action: 'remove', body });
  }
  for (const body of after.bodies) {
    const prev = before.bodies.find(b => b.slot === body.slot);
    if (!prev) { changes.push({ action: 'spawn', body }); continue; }
    if (prev.scale !== body.scale || prev.volume !== body.volume || prev.instrument !== body.instrument || prev.shape !== body.shape) {
      changes.push({ action: 'edit', body });
    } else if (prev.on !== body.on) changes.push({ action: body.on ? 'unmute' : 'mute', body });
    if (prev.pinned !== body.pinned || (body.pinned && Math.hypot(body.u - prev.u, body.v - prev.v) > 0.001)) {
      changes.push({ action: body.pinned ? 'pin' : 'drop', body });
    }
  }
  return changes;
}
