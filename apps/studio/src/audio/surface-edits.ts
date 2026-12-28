import type { DeviceRef } from '@wubl/engine';
import { isFlowParamBatch, type Hello } from '@wubl/protocol';
import { builtinPin } from '../builtin-projection.ts';
import { samePin } from '../module-kind.ts';
import { matchesSession, type Session } from './sessions.ts';
import type { Studio } from './studio.ts';
import type { TorusControls } from './torus-controls.ts';

type Edit = (inst: string, update: (ref: DeviceRef) => DeviceRef, group?: string) => boolean;

// Torus saves the changes with the scene so they arrive in a single Signal.
// FLOW treats surface state as opaque, so check the embedded controls here.
function torusRecall(state: string, hello: Hello) {
  try {
    const { recall, ...scene } = JSON.parse(state);
    const { setup, presets, slot } = scene;
    if (setup?.id !== 'custom-stage' || !Array.isArray(setup.probes) || !Array.isArray(presets)
      || !Number.isInteger(slot) || slot < 0 || slot >= setup.probes.length) return;
    if (Array.isArray(recall) && !recall.length) return { state: JSON.stringify(scene), changes: [] };
    const batch: unknown = { type: 'param.batch', changes: recall };
    if (!isFlowParamBatch(batch) || !batch.changes.every(({ id, value }) =>
      hello.params.some(p => p.id === id && value >= p.min && value <= p.max))) return;
    return { state: JSON.stringify(scene), changes: batch.changes };
  } catch {
    // A malformed recall cannot be applied as an ordinary save either.
  }
}

export function saveSurface(studio: Studio, s: Session, ref: DeviceRef | undefined, state: string, torus: TorusControls) {
  if (!ref) return;
  if (s.info.kind !== 'torus' || !state.startsWith('{"recall":')) {
    if (ref.state !== state) studio.onSurfaceState?.(ref.id, state);
    return;
  }
  if (!s.info.hello || s.handle.protocol !== 'flow' || !matchesSession(s, ref)
    || !torus.ownsSurface(s) || !samePin(s.info.pin, builtinPin('torus'))) return;
  const edit = torusRecall(state, s.info.hello);
  if (edit && (ref.state !== edit.state || edit.changes.some(({ id, value }) => ref.params[id] !== value))) {
    studio.onParamBatch?.(ref.id, edit.changes, edit.state);
  }
}

/** Drags coalesce by time. A batch is an explicit edit with its own undo step. */
export function bindSurfaceEdits(studio: Studio, edit: Edit) {
  let previous = '';
  let last = 0;
  let start = 0;
  function gesture(inst: string) {
    const now = performance.now();
    if (inst !== previous || now - last > 300) start = now;
    previous = inst;
    last = now;
    return `surface:${inst}:${start}`;
  }
  studio.onSurfaceState = (inst, state) => {
    edit(inst, d => ({ ...d, state }), gesture(inst));
  };
  studio.onSurfaceParam = (inst, id, value) => {
    if (edit(inst, d => ({ ...d, params: { ...d.params, [id]: value } }), gesture(inst))) {
      studio.scheduler.param(inst, id, value);
    }
  };
  studio.onParamBatch = (inst, changes, state) => {
    previous = '';
    const values = Object.fromEntries(changes.map(({ id, value }) => [id, value]));
    if (!edit(inst, d => ({ ...d, params: { ...d.params, ...values }, ...(state !== undefined && { state }) }))) return;
    for (const { id, value } of changes) studio.scheduler.param(inst, id, value);
  };
}
