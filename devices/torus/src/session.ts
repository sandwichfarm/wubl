import type { SurfaceApi } from '@wubl/device';
import { buildCustomPreset, sanitizeCustomPreset, MAX_CUSTOM_PRESETS, type LiveSetupSnapshot, type CustomPreset } from './instrument/presets.ts';

type Recall = { id: string; value: number }[];

export function saveSetup(snapshot: LiveSetupSnapshot | null, presets: CustomPreset[], active: string | null, slot = 0) {
  const setup = snapshot && buildCustomPreset({ snapshot, name: 'Stage', id: 'custom-stage', createdAt: 0 });
  return JSON.stringify({ setup, presets, active, slot });
}

/** Only the edit carries controls. A saved scene can be restored without replaying them. */
export function presetEdit(state: string, recall?: Recall) {
  return recall ? JSON.stringify({ recall, ...JSON.parse(state) }) : state;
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

// A drag may keep sending edits while audio is suspended. If it outlasts
// this history, let the host take over instead of guessing at older values.
const MAX_PENDING = 256;

/** Listen to each scheduled value before the next animation frame. A drag
 * from A to B and back to A can produce all three events in one render. */
export function bindControls(api: SurfaceApi, apply: (id: string, value: number) => void) {
  const local: Record<string, number> = {};
  const remote: Record<string, number> = {};
  // An empty queue means the last event confirmed the last edit. Null marks
  // a host override, even when undo returned to the previous displayed value.
  const pending = new Map<string, number[] | null>();

  function receive(id: string, value: number) {
    const edits = pending.get(id);
    if (!edits) return;
    if (edits[0] === value) edits.shift();
    else pending.set(id, null);
  }

  function send(id: string, value: number, recall?: Recall) {
    const edits = pending.get(id) ?? [];
    if (edits.length === MAX_PENDING) edits.shift();
    edits.push(value);
    pending.set(id, edits);
    if (recall) recall.push({ id, value });
    else api.setParam(id, value);
  }

  function sync(values: Record<string, number>, restoring: boolean, preset = false) {
    if (restoring) pending.clear();
    const recall: Recall | undefined = preset && !restoring ? [] : undefined;
    const params = api.view().params;
    for (const [id, value] of Object.entries(values)) {
      const host = params[id];
      if (host === undefined) continue;
      const edit = !restoring && id in local && local[id] !== value;
      const edits = pending.get(id);
      const confirmed = edits?.length === 0;
      const changed = restoring || edits === null || remote[id] !== host;
      if (confirmed || edits === null) pending.delete(id);
      remote[id] = host;
      local[id] = value;
      // Include a reversal of an in-flight edit in the same scene save.
      // Waiting for its echo could create a second undo entry.
      if (recall) {
        if (value !== host || edits?.length) send(id, value, recall);
        continue;
      }
      if (value === host) continue;
      // Reassert a quick return to the old value once the intervening
      // write arrives. Leave earlier echoes alone while more are in flight.
      if (edit || confirmed) {
        send(id, value);
      } else if (changed && !edits) {
        local[id] = host;
        apply(id, host);
      }
    }
    return recall;
  }

  return { receive, sync };
}
