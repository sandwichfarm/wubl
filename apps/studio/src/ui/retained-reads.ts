import { untrack } from 'svelte';

/** A hidden retained view must not subscribe to live store changes. */
export function retainedReads<T extends object>(target: T, active: () => boolean): T {
  // A live read subscribes only to the data that it uses. If the data
  // changes while hidden, detach on that first change and wait for the
  // panel to come back. Static reads need no work on either transition.
  const reading = () => untrack(active) || active();
  const methods = new Map<PropertyKey, { source: object; call: (...args: unknown[]) => unknown }>();
  return new Proxy(target, {
    get(object, key) {
      const enabled = reading();
      const read = () => Reflect.get(object, key, object);
      const value = enabled ? read() : untrack(read);
      if (typeof value !== 'function') return value;
      const cached = methods.get(key);
      if (cached?.source === value) return cached.call;
      const call = (...args: unknown[]) => {
        const invoke = () => Reflect.apply(value, object, args);
        return reading() ? invoke() : untrack(invoke);
      };
      methods.set(key, { source: value, call });
      return call;
    },
    set(object, key, value) { return Reflect.set(object, key, value, object); },
  });
}
