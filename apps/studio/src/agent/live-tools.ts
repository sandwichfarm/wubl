import { RENDER_REASON } from '../live-render.ts';
import type { Store } from '../state.svelte.ts';
import { ToolError } from './args.ts';

const LIVE_TOOLS = new Set(['play_notes', 'get_levels', 'listen_live', 'preview']);
const LIVE_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  transport: ['play', 'stop', 'launch_clip', 'launch_scene', 'stop_clips', 'play_song'],
  clip: ['launch', 'stop'],
  scene: ['launch'],
  track: ['stop', 'back_to_timeline'],
  timeline: ['back_to_timeline'],
  record: ['arm', 'start'],
  module: ['arm_live'],
  module_health: ['listen'],
};

/** Comparing two existing renders or sound files needs no modules. */
export function startsRender(name: string, input: Record<string, unknown>): boolean {
  switch (name) {
    case 'render_preview': case 'export_stems': return true;
    case 'project': return input.action === 'export_audio';
    case 'track': return input.action === 'bounce' || input.action === 'freeze';
    case 'playback_performance': return input.action === 'freeze';
    case 'objective': return input.action === 'start' || input.action === 'iterate';
    case 'compare_audio': return Array.isArray(input.variants);
    case 'sound': return input.action === 'compare' && (input.range !== undefined || input.track !== undefined);
    default: return false;
  }
}

function needsModules(name: string, input: Record<string, unknown>) {
  return LIVE_TOOLS.has(name) || startsRender(name, input)
    || (name === 'set_studio' && input.record !== undefined)
    || (typeof input.action === 'string' && LIVE_ACTIONS[name]?.includes(input.action));
}

/** Check each resolved batch operation too. A render can begin between two steps. */
export function checkLiveAction(store: Store, name: string, input: Record<string, unknown>): void {
  if (store.liveRender && needsModules(name, input)) throw new ToolError(RENDER_REASON);
}

/** Permission may have taken long enough for a render to start. */
export async function armInput(store: Store) {
  const ok = await store.armLive();
  if (store.liveRender) throw new ToolError(RENDER_REASON);
  return ok;
}
