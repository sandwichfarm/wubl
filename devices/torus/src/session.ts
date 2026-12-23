import type { SurfaceApi } from '@wubl/device';
import { buildCustomPreset, sanitizeCustomPreset, MAX_CUSTOM_PRESETS, type LiveSetupSnapshot, type CustomPreset } from './instrument/presets.ts';

export function saveSetup(snapshot: LiveSetupSnapshot | null, presets: CustomPreset[], active: string | null, slot = 0) {
  const setup = snapshot && buildCustomPreset({ snapshot, name: 'Stage', id: 'custom-stage', createdAt: 0 });
  return JSON.stringify({ setup, presets, active, slot });
}

export function readSetup(state: string) {
  try {
    const { setup, presets, active, slot } = JSON.parse(state || '{"presets":[]}');
    if (!Array.isArray(presets)) return null;
    return {
      setup: sanitizeCustomPreset(setup),
      presets: presets.slice(0, MAX_CUSTOM_PRESETS).map(sanitizeCustomPreset).filter((p): p is CustomPreset => !!p),
      slot: Number.isInteger(slot) ? slot : 0,
      active: typeof active === 'string' ? active : null,
    };
  } catch {
    return null;
  }
}

/** Reconcile stage edits with scheduled encoder changes once per animation frame.
 * Keep the last observations separate: the shell echoes a drag slightly later. */
export function bindControls(api: SurfaceApi, apply: (id: string, value: number) => void) {
  const local: Record<string, number> = {};
  const remote: Record<string, number> = {};
  const pending = new Map<string, number>();
  return (values: Record<string, number>, restoring: boolean) => {
    const params = api.view().params;
    for (const [id, value] of Object.entries(values)) {
      const host = params[id];
      if (host === undefined) continue;
      const edit = !restoring && id in local && local[id] !== value;
      const changed = restoring || remote[id] !== host;
      const echo = !restoring && pending.get(id) === host;
      if (changed) pending.delete(id);
      remote[id] = host;
      local[id] = value;
      if (value === host) continue;
      // A quick return to the last observed host value needs no write
      // until the intervening edit arrives (e.g. empty stage, then recall).
      if (edit || echo) {
        pending.set(id, value);
        api.setParam(id, value);
      } else if (changed) {
        // An applied host value is already accounted for, even when the
        // next render delivers undo or another automation point immediately.
        local[id] = host;
        apply(id, host);
      }
    }
  };
}
