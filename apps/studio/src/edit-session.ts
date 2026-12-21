import type { Project } from '@wubl/engine';
import { ToolError } from './agent/args.ts';
import { removeChange } from './agent/proposals.ts';
import type { Actor, Step } from './history.ts';
import type { Store } from './state.svelte.ts';

/**
 * Share the studio, but let methods keep the calling handle as `this`, including after
 * an await. Accessors run on the real object: compiled $state fields are private.
 * The two services that edit the project must follow the same handle back to it.
 */
export function editHandle(store: Store, overrides: Partial<Store>, { localWrites = false } = {}): Store {
  const services = new Map<object, object>();
  const handle: Store = new Proxy(store, {
    get(target, key) {
      if (Object.hasOwn(overrides, key)) return Reflect.get(overrides, key);
      const value = Reflect.get(target, key);
      if ((key !== 'audioWork' && key !== 'sound') || !value) return value;
      if (!services.has(value)) services.set(value, serviceHandle(value, store, handle));
      return services.get(value);
    },
    set(target, key, value) {
      return Reflect.set(localWrites || Object.hasOwn(overrides, key) ? overrides : target, key, value);
    },
  });
  return handle;
}

function serviceHandle(service: object, store: Store, handle: Store): object {
  return new Proxy(service, {
    get(target, key) {
      const value = Reflect.get(target, key);
      return value === store ? handle : value;
    },
    set: (target, key, value) => Reflect.set(target, key, value),
  });
}

const calls = new WeakMap<Store, EditSession>();
export const sessionOf = (store: Store) => calls.get(store);

export interface EditOptions {
  actor?: Actor;
  label?: string;
  atomic?: boolean;
}

interface HistoryEdit {
  before: Project;
  after: Project;
  label: string;
  mergeInto?: Step;
  session?: EditSession;
}

/** Preserve step identity on a merge. A new step must also track any history displaced for rollback. */
export function recordStep(undo: Step[], redo: Step[], edit: HistoryEdit): void {
  const { before, after, label, mergeInto, session } = edit;
  if (mergeInto) {
    mergeInto.after = after;
    mergeInto.label = label;
    return;
  }
  const step: Step = { before, after, label, actor: session?.actor ?? 'you', at: Date.now() };
  undo.push(step);
  const displaced = undo.length > 200 ? undo.shift() : undefined;
  session?.add(step, redo, displaced);
}

/** One call can own several steps when another writer edits in between. */
export class EditSession {
  readonly handle: Store;
  readonly actor: Actor;
  label?: string;
  private readonly steps = new Set<Step>();
  private previousRedo: Step[] = [];
  private displaced?: Step;
  private navigation?: { before: Project; after: Project };
  step?: Step;
  closed = false;

  constructor(readonly store: Store, opts: EditOptions, private readonly position: number) {
    this.actor = opts.actor ?? 'you';
    this.label = opts.label;
    this.handle = editHandle(store, {});
    calls.set(this.handle, this);
  }

  checkPosition(position: number): void {
    if (!this.closed && position !== this.position) {
      throw new ToolError('History moved while this call was waiting. Check the song and try again.');
    }
  }

  moved(before: Project, after: Project): void {
    this.navigation = { before, after };
  }

  add(step: Step, redo: Step[], displaced?: Step): void {
    if (this.closed) return;
    if (!this.step) {
      this.previousRedo = redo;
      this.displaced = displaced;
    }
    this.steps.add(step);
    this.step = step;
  }

  /** Reconstruct the song without this call. Undone steps are already absent. */
  before(project: Project, undo: Step[], conflicts?: Set<string>): Project {
    if (this.navigation) return removeChange(project, this.navigation, conflicts);
    return without(project, undo.filter(step => this.steps.has(step)), conflicts);
  }

  /** Strip failed edits from both sides of the cursor so undo and redo cannot resurrect them. */
  rollback(undo: Step[], redo: Step[], cause: unknown) {
    const conflicts = new Set<string>();
    const project = this.before(this.store.project, undo, conflicts);
    const all = [...undo, ...[...redo].reverse()];
    const remove: Step[] = [];
    let branched = false;
    for (const step of all) {
      if (this.steps.has(step)) remove.push(step);
      else if (remove.length) {
        branched = true;
        step.before = without(step.before, remove);
        step.after = without(step.after, remove);
      }
    }
    const keep = (step: Step) => !this.steps.has(step);
    const past = undo.filter(keep), future = redo.filter(keep);
    if (remove.length && !branched) future.unshift(...this.previousRedo);
    if (this.displaced && remove.length && past.length + future.length < 200) past.unshift(this.displaced);
    const message = cause instanceof Error ? cause.message : String(cause);
    const error = conflicts.size ? new ToolError(`${message}. Kept later edits to ${[...conflicts].join(', ')}.`) : cause;
    return { project, undo: past, redo: future, error };
  }
}

function without(project: Project, steps: Step[], conflicts?: Set<string>): Project {
  return steps.reduceRight((p, step) => removeChange(p, step, conflicts), project);
}
