/**
 * Where a setting is kept. Most of today's preferences already have a localStorage key (some a whole key, some a
 * field of a JSON object, some '1'/'0'); a slot reads and writes exactly that shape, so moving a preference into
 * the registry never loses what someone chose. New settings default to a field of one `wubl.settings` object.
 *
 * The backing store is injectable: localStorage in the studio, a Map in tests and headless tools.
 */
export type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface Slot {
  /** The localStorage key it lives under (for the docs and the export file). */
  readonly key: string;
  /** The stored value, or undefined when nothing is stored or it can't be read. Not validated here. */
  read(kv: KV): unknown;
  write(kv: KV, v: unknown): void;
  /** Forget it, so the default applies again. */
  clear(kv: KV): void;
}

const safe = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };
const put = (kv: KV, k: string, v: string): void => { try { kv.setItem(k, v); } catch { /* full or refused */ } };

/** A whole key holding JSON. */
export const json = (key: string): Slot => ({
  key,
  read: (kv) => safe(() => { const r = kv.getItem(key); return r === null ? undefined : JSON.parse(r) as unknown; }),
  write: (kv, v) => put(kv, key, JSON.stringify(v)),
  clear: (kv) => safe(() => kv.removeItem(key)),
});

/** A whole key holding a plain string; `parse` turns it back (a number, 'auto' …). */
export const raw = (key: string, parse: (s: string) => unknown = (s) => s): Slot => ({
  key,
  read: (kv) => safe(() => { const r = kv.getItem(key); return r === null ? undefined : parse(r); }),
  write: (kv, v) => put(kv, key, String(v)),
  clear: (kv) => safe(() => kv.removeItem(key)),
});

/** A key holding '1' or '0'. `invert`: the key says the opposite of the setting (`wubl.vault.skip`). */
export const flag = (key: string, invert = false): Slot => ({
  key,
  read: (kv) => safe(() => { const r = kv.getItem(key); return r === null ? undefined : (r === '1') !== invert; }),
  write: (kv, v) => put(kv, key, (v === true) !== invert ? '1' : '0'),
  clear: (kv) => safe(() => kv.removeItem(key)),
});

/** One field of a JSON object kept under `key`; the object's other fields are kept as they are. */
export const field = (key: string, name: string): Slot => {
  const obj = (kv: KV): Record<string, unknown> => {
    const o = safe(() => JSON.parse(kv.getItem(key) ?? '{}') as unknown);
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : {};
  };
  return {
    key,
    read: (kv) => { const o = obj(kv); return Object.hasOwn(o, name) ? o[name] : undefined; },
    write: (kv, v) => put(kv, key, JSON.stringify({ ...obj(kv), [name]: v })),
    clear: (kv) => { const { [name]: _drop, ...rest } = obj(kv); put(kv, key, JSON.stringify(rest)); },
  };
};

/** Where settings without their own slot go. */
export const SETTINGS_KEY = 'wubl.settings';

/** A Map-backed store for tests and tools that run without a browser. */
export function memoryKV(init: Record<string, string> = {}): KV & { readonly data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
}

/** localStorage when there is one (it can throw in some private modes). */
export const browserKV = (): KV | null => safe(() => (typeof localStorage === 'undefined' ? null : localStorage)) ?? null;
