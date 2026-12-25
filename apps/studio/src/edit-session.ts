import { ProjectHistory, type EditWriter } from '@wubl/engine';
import { ToolError } from './agent/args.ts';
import { removeChange } from './agent/proposals.ts';
import { describeChange, type Actor } from './history.ts';
import { guardViolation } from './agent/guard.ts';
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

/** Both a live writer and a disposable draft consult the musician's current permissions. */
export function projectHistory(store: Store, describe = describeChange): ProjectHistory {
  return new ProjectHistory(store.project, {
    describe,
    stale: () => new ToolError('History moved while this call was waiting. Check the song and try again.'),
    authorize(before, after, undo) {
      const why = guardViolation(before, after, { mode: store.agentMode, scope: store.agentScope });
      if (why) throw new ToolError(undo ? `that undo would ${why.replace(/^the /, 'change what ')}` : why);
    },
  });
}

/** The handle follows asynchronous calls. Rust owns which revisions belong to it. */
export class EditSession {
  readonly handle: Store;
  readonly writer: EditWriter;
  label?: string;

  constructor(readonly store: Store, opts: EditOptions, private readonly history: ProjectHistory) {
    this.writer = history.begin(opts.actor === 'agent');
    this.label = opts.label;
    this.handle = editHandle(store, {});
    calls.set(this.handle, this);
  }

  before() {
    return this.history.before(this.writer, (project, before, after) => removeChange(project, { before, after }));
  }

  rollback(cause: unknown) {
    const conflicts = new Set<string>();
    const project = this.history.rollback(this.writer, (current, before, after, report) =>
      removeChange(current, { before, after }, report ? conflicts : undefined));
    const message = cause instanceof Error ? cause.message : String(cause);
    const error = conflicts.size ? new ToolError(`${message}. Kept later edits to ${[...conflicts].join(', ')}.`) : cause;
    return { project, error };
  }
}
