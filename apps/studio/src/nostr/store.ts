/** A tiny framework-free observable value. Svelte components can bind with `$effect(() => s.subscribe(...))`. */
export interface Readable<T> {
  getState(): T;
  /** Calls `fn` immediately with the current value and on every change. Returns an unsubscribe function. */
  subscribe(fn: (value: T) => void): () => void;
}

export interface Store<T> extends Readable<T> {
  set(value: T): void;
  update(fn: (value: T) => T): void;
}

export function store<T>(initial: T): Store<T> {
  let value = initial;
  const subscribers = new Set<(value: T) => void>();
  return {
    getState: () => value,
    subscribe(fn) {
      subscribers.add(fn);
      fn(value);
      return () => { subscribers.delete(fn); };
    },
    set(next) {
      value = next;
      for (const fn of [...subscribers]) fn(value);
    },
    update(fn) { this.set(fn(value)); },
  };
}

/** Key-value storage the nostr modules persist to. The app adapts `idbKV`; tests use `memoryKV()`. */
export interface KV {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export function memoryKV(seed: Record<string, unknown> = {}): KV & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>(Object.entries(seed).map(([k, v]) => [k, structuredClone(v)]));
  return {
    data,
    get: async key => structuredClone(data.get(key)),
    set: async (key, value) => { data.set(key, JSON.parse(JSON.stringify(value))); },
    delete: async key => { data.delete(key); },
  };
}

/** Injectable time so tests never wait on real timers. */
export interface Clock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  }),
};

/** MB/s for the queue lanes and the status chip ("2.4 MB/s"); empty when idle. */
export function formatRate(bytesPerSecond: number | undefined): string {
  if (!bytesPerSecond || bytesPerSecond < 1) return '';
  const mb = bytesPerSecond / 1e6;
  return (mb >= 10 ? mb.toFixed(0) : mb >= 0.1 ? mb.toFixed(1) : mb.toFixed(2)) + ' MB/s';
}
