import { untrack } from 'svelte';

/** A hidden retained view must not subscribe to live store changes. */
export function retainedReads<T extends object>(target: T, active: () => boolean): T {
  const methods = new Map<PropertyKey, { source: object; call: (...args: unknown[]) => unknown }>();
  return new Proxy(target, {
    get(object, key) {
      const enabled = active();
      const read = () => Reflect.get(object, key, object);
      const value = enabled ? read() : untrack(read);
      if (typeof value !== 'function') return value;
      const cached = methods.get(key);
      if (cached?.source === value) return cached.call;
      const call = (...args: unknown[]) => {
        const invoke = () => Reflect.apply(value, object, args);
        return active() ? invoke() : untrack(invoke);
      };
      methods.set(key, { source: value, call });
      return call;
    },
    set(object, key, value) { return Reflect.set(object, key, value, object); },
  });
}
