import type { DeviceRef } from '@wubl/engine';
import type { Studio } from './studio.ts';

type Edit = (inst: string, update: (ref: DeviceRef) => DeviceRef, group?: string) => boolean;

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
  studio.onParamBatch = (inst, changes) => {
    previous = '';
    const values = Object.fromEntries(changes.map(({ id, value }) => [id, value]));
    if (!edit(inst, d => ({ ...d, params: { ...d.params, ...values } }))) return;
    for (const { id, value } of changes) studio.scheduler.param(inst, id, value);
  };
}
