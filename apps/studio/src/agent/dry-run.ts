import { emptyArrangement, hasRegions, meterMap, returnsOf, Scheduler } from '@wubl/engine';
import { BLOCK, SAMPLE_RATE } from '../audio/backend.ts';
import { editHandle, projectHistory } from '../edit-session.ts';
import type { Store } from '../state.svelte.ts';
import { bindProject, ToolError, type AgentTool } from './args.ts';
import { startsRender } from './live-tools.ts';
import { bindReturns } from './routing.ts';

/** A checked freeze belongs to this draft, even if a later operation reorders tracks. */
const freezes = new WeakMap<Pick<Store, 'project'>, Set<string>>();
export const checkedFreezes = (store: Pick<Store, 'project'>) => freezes.get(store);
export const isDryRun = (store: Store) => freezes.has(store);

// These actions write outside the project. Discarding a draft cannot undo them.
const external = new Set(['transport', 'patch_module', 'play_notes', 'preview']);
const externalActions: Record<string, readonly string[]> = {
  module: ['arm_live', 'disarm_live', 'reload'], module_health: ['recover', 'listen'],
  settings: ['set'], midi_map: ['map', 'clear'], presets: ['save', 'delete'],
  sample: ['import', 'delete', 'describe', 'edit', 'stretch'],
  sound: ['commission', 'adopt', 'correct', 'refine', 'cancel', 'reject', 'map'],
};

function checkOperation(name: string, input: Record<string, unknown>) {
  const checkedOnly = (name === 'track' || name === 'playback_performance') && input.action === 'freeze';
  if (!checkedOnly && startsRender(name, input)) refuseRender();
  const writesLayout = name === 'layout' && (input.save !== undefined || input.delete !== undefined);
  const runsTeam = name === 'delegate' && input.action !== 'team';
  const playsSound = name === 'sound' && input.action === 'preview' && input.play === true;
  if (writesLayout || runsTeam || playsSound || external.has(name) || externalActions[name]?.includes(String(input.action))) {
    throw new ToolError(`${name} changes the running studio, which a dry run can't undo. Leave it out of the dry run.`);
  }
}

function refuseRender(): never {
  throw new ToolError('a dry run never renders. Leave rendering tools out of the dry run.');
}

/** Even a simple project edit can send a parameter or a panic straight to the scheduler. */
function draftStudio(store: Store) {
  const values = new Map<PropertyKey, unknown>();
  // Diagnostics need no playback plan. Capture the score now so a later
  // scheduler request still sees this draft's starting revision.
  const initial = store.project;
  values.set('resume', async () => {});
  values.set('enableLive', async () => true);
  for (const key of ['renderBuffers', 'exportWav', 'exportStems']) values.set(key, refuseRender);
  return new Proxy(store.studio, {
    get(target, key) {
      if (key === 'scheduler' && !values.has(key)) values.set(key, new Scheduler(initial, SAMPLE_RATE, BLOCK));
      return values.has(key) ? values.get(key) : Reflect.get(target, key);
    },
    set(_target, key, value) { values.set(key, value); return true; },
  });
}

/** Store methods still validate their inputs. Their immutable project and selection stay here. */
function draftStore(store: Store): Store {
  const studio = draftStudio(store);
  const edits = projectHistory(store);
  const writer = edits.begin(true);
  let track = store.track;
  const draft: Store = editHandle(store, {
    studio, project: store.project, scene: store.scene, bus: store.bus, region: store.region,
    get track() { return track; },
    set track(value) { track = value; draft.bus = null; },
    get arrangement() { return draft.project.arrangement ?? emptyArrangement(draft.project.tracks.length); },
    get hasTimeline() { return hasRegions(draft.project.arrangement); },
    get meter() { return meterMap(draft.project.arrangement?.meter); },
    get chain() { return draft.bus ?? draft.track; },
    get selectedTrack() { return draft.project.tracks[draft.track]!; },
    get selectedRegion() {
      const r = draft.region;
      return r ? draft.arrangement.lanes[r.track]?.find(item => item.id === r.id) ?? null : null;
    },
    get selectedClip() {
      const clip = draft.region?.track === draft.track ? draft.selectedRegion?.clip : undefined;
      return clip ?? draft.selectedTrack.slots[draft.scene] ?? null;
    },
    flash(message) { draft.status = message; },
    swapProject(fn) { draft.edit(fn); },
    edit(fn) {
      const next = edits.commit(fn(draft.project), { history: false }, writer) ?? draft.project;
      draft.project = next;
      studio.scheduler.project = next;
    },
  }, { localWrites: true });
  freezes.set(draft, new Set());
  return draft;
}

/** Argument parsing must see tracks and returns made by earlier operations, only during dispatch. */
function bindInputs(store: Store) {
  bindProject(() => store.project);
  bindReturns(() => returnsOf(store.project).length);
}

export function dryRunner(store: Store) {
  const draft = draftStore(store);
  return (tool: AgentTool, input: Record<string, unknown>) => {
    checkOperation(tool.name, input);
    bindInputs(draft);
    try { return tool.run(draft, input); }
    finally { bindInputs(store); }
  };
}
