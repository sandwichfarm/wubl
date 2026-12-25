import type { Project, Track } from './project.ts';
import { Commit, EditHistory, EditWriter, scene_destinations, track_sources } from './generated/engine.js';

export type { EditWriter };

interface Host {
  /** Throws the host's permission error if this agent change is forbidden. */
  authorize(before: Project, after: Project, undo: boolean): void;
  describe(before: Project, after: Project): string;
  stale(): Error;
}

interface Edit {
  coalesce?: string;
  history?: boolean;
  label?: string;
}

type Remove = (current: Project, before: Project, after: Project, report: boolean) => Project;

function summary(label: string, agent: boolean, at: number) {
  return { label, actor: agent ? 'agent' as const : 'you' as const, at };
}

/**
 * Rust holds immutable project references in chronological order. Only the history
 * browser and sample keeper request the list. An edit returns one reference.
 */
export class ProjectHistory {
  readonly #timeline: EditHistory;
  readonly #host: Host;
  readonly #musician = EditWriter.musician();

  constructor(project: Project, host: Host) {
    this.#timeline = new EditHistory(project);
    this.#host = host;
  }

  get past() { return this.#timeline.past; }
  get future() { return this.#timeline.future; }
  get crossedReplacement() { return this.#timeline.crossedReplacement; }

  begin(agent: boolean): EditWriter { return this.#timeline.begin(agent); }
  clear(): void { this.#timeline.clear(); }
  markReplacement(): void { this.#timeline.markReplacement(); }

  /** Check before evaluating an edit callback, which may have its own effects. */
  checkPosition(writer: EditWriter): void {
    if (!this.#timeline.canWrite(writer)) throw this.#host.stale();
  }

  commit(next: Project, edit: Edit, writer = this.#musician, label?: string, current?: Project): Project | undefined {
    if (next === current) return;
    const key = writer === this.#musician ? edit.coalesce || undefined : undefined;
    const describe = edit.history === false ? undefined : label ?? edit.label ?? this.#host.describe;
    const saved = this.#timeline.commit(
      writer, next, key, key ? performance.now() : 0, this.#host.authorize, describe,
    );
    if (saved === Commit.Stale) throw this.#host.stale();
    return saved === Commit.Unchanged ? undefined : next;
  }

  goto(position: number, writer = this.#musician): Project | undefined {
    if (Number.isNaN(position) && !this.past && !this.future) throw new TypeError('No revision in an empty history');
    return this.#timeline.navigate(writer, position, this.#host.authorize);
  }

  before(writer: EditWriter, remove: Remove): Project {
    return this.#timeline.before(writer, remove);
  }

  rollback(writer: EditWriter, remove: Remove): Project {
    return this.#timeline.rollback(writer, remove);
  }

  relabel(writer: EditWriter, label: string): boolean {
    return this.#timeline.relabel(writer, label);
  }

  summaries(): readonly ReturnType<typeof summary>[] {
    return this.#timeline.summaries(summary);
  }

  projects(): Project[] {
    return [...new Set<Project>(this.#timeline.projects())];
  }
}

export { EditDecision, EditField, authorizeEdit } from './generated/engine.js';

// The scheduler and module router both consume the same move. Weak keys
// let either immutable snapshot disappear as soon as history drops it.
const movements = new WeakMap<object, WeakMap<object, number[]>>();

/** Only distinctions between original IDs matter. A single extra token
 * represents a new ID, while zero denotes a missing scene. */
function mapping<T, K>(
  before: readonly T[], after: readonly T[], identity: (item: T) => K,
  resolve: (a: Uint32Array, b: Uint32Array) => Int32Array | undefined,
): number[] | null {
  const known = movements.get(before);
  const cached = known?.get(after);
  if (cached) return cached.slice();
  const tokens = new Map<K, number>();
  const a = new Uint32Array(before.length), b = new Uint32Array(after.length);
  for (let i = 0; i < before.length; i++) {
    const key = identity(before[i]!);
    if (key == null) continue;
    let id = tokens.get(key);
    if (id === undefined) {
      id = tokens.size + 1;
      tokens.set(key, id);
    }
    a[i] = id;
  }
  for (let i = 0; i < after.length; i++) {
    const key = identity(after[i]!);
    if (key != null) b[i] = tokens.get(key) ?? tokens.size + 1;
  }
  const moved = resolve(a, b);
  if (!moved) return null;
  const result = Array<number>(moved.length);
  for (let i = 0; i < moved.length; i++) result[i] = moved[i]!;
  const entries = known ?? new WeakMap<object, number[]>();
  entries.set(after, result.slice());
  if (!known) movements.set(before, entries);
  return result;
}

// A null mapping for two different arrays proves every ID in this order
// is unique. Reuse that proof for parameter and clip edits with the same IDs.
const stableOrder = new WeakMap<readonly Track[], readonly string[]>();

export function trackRemap(before: readonly Track[], after: readonly Track[]): number[] | null {
  if (before === after) return null;
  const order = stableOrder.get(before);
  if (order && order.length === before.length && order.length === after.length &&
      order.every((id, i) => before[i]!.id === id && after[i]!.id === id)) {
    stableOrder.set(after, order);
    return null;
  }
  const from = mapping(before, after, track => track.id, track_sources);
  if (!from) {
    const ids = before.map(track => track.id);
    stableOrder.set(before, ids);
    stableOrder.set(after, ids);
  }
  return from;
}

export function sceneRemap(before: Project['scenes'], after: Project['scenes']): number[] | null {
  return before === after ? null : mapping(before, after, scene => scene, scene_destinations);
}
