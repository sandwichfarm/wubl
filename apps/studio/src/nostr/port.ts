/**
 * Calls across a worker boundary. `expose` answers an object's methods on one side, `remote` calls them from the
 * other. Arguments are structured-cloned, with two additions: a function becomes a callback that runs on the caller's
 * side (awaitable), and an AbortSignal aborts on the other side too. Both work as an argument or one level inside one.
 */
export interface Port {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent) => void) | null;
}
type Method = (...args: never[]) => unknown;
/** The same methods, all asynchronous. */
export type Remote<T> = { [K in keyof T as T[K] extends Method ? K : never]: T[K] extends (...a: infer A) => infer R ? (...a: A) => Promise<Awaited<R>> : never };
type Failure = { message: string; name: string; fault?: unknown };
type Message =
  | { t: 'call'; id: number; op: string; args: unknown[] }
  | { t: 'back'; id: number; fn: number; args: unknown[] }
  | { t: 'done'; id: number; value?: unknown; error?: Failure }
  | { t: 'abort'; signal: number };
const FN = '\u0000fn', SIGNAL = '\u0000signal';

/** A callback can give its caller ownership of freshly decoded channels. Never mark shared store buffers. */
const owned = new WeakSet<ArrayBufferView[]>();
export function transferViews<T extends ArrayBufferView[]>(views: T): T { owned.add(views); return views; }

class Wire {
  private next = 1;
  private readonly waiting = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void }>();
  private readonly fns = new Map<number, (...a: unknown[]) => unknown>();
  private readonly signals = new Map<number, AbortController>();
  private closed: Error | null = null;

  /** `transfer`: hand whole buffers over instead of copying them. Only for a side that never uses them again. */
  constructor(private readonly port: Port, private readonly transfer: boolean, private readonly api?: Record<string, unknown>) {
    port.onmessage = (e) => void this.receive(e.data as Message);
  }

  private post(m: Message, values: unknown[]) {
    const given = m.t === 'done' && Array.isArray(m.value) && owned.delete(m.value) ? m.value : undefined;
    const views = given ?? (this.transfer ? values : []);
    const buffers = [...new Set(views.filter((v): v is ArrayBufferView => ArrayBuffer.isView(v)
      && (given || v.byteLength > 65536) && v.buffer instanceof ArrayBuffer && v.byteLength === v.buffer.byteLength).map(v => v.buffer as ArrayBuffer))];
    this.port.postMessage(m, buffers);
  }

  call(op: string, args: unknown[]): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closed);
    const fns: number[] = [], stops: (() => void)[] = [];
    const pack = (v: unknown, deep: boolean): unknown => {
      if (typeof v === 'function') { const fn = this.next++; this.fns.set(fn, v as () => unknown); fns.push(fn); return { [FN]: fn }; }
      if (v instanceof AbortSignal) {
        // A separate abort message would arrive after the worker could start a request.
        if (v.aborted) return { [SIGNAL]: 'aborted' };
        const signal = this.next++, abort = () => this.port.postMessage({ t: 'abort', signal } satisfies Message);
        v.addEventListener('abort', abort, { once: true });
        stops.push(() => v.removeEventListener('abort', abort));
        return { [SIGNAL]: signal };
      }
      return deep && v && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pack(x, false)])) : v;
    };
    const id = this.next++, packed = args.map((a) => pack(a, true));
    return new Promise<unknown>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.post({ t: 'call', id, op, args: packed }, packed);
    }).finally(() => { for (const f of fns) this.fns.delete(f); for (const s of stops) s(); });
  }

  private unpack(v: unknown, deep: boolean, signals: number[]): unknown {
    if (!v || Object.getPrototypeOf(v) !== Object.prototype) return v;
    const o = v as Record<string, unknown>;
    if (typeof o[FN] === 'number') return (...args: unknown[]) => new Promise((resolve, reject) => {
      const id = this.next++;
      this.waiting.set(id, { resolve, reject });
      this.post({ t: 'back', id, fn: o[FN] as number, args }, args);
    });
    if (o[SIGNAL] === 'aborted') return AbortSignal.abort();
    if (typeof o[SIGNAL] === 'number') { const c = new AbortController(); this.signals.set(o[SIGNAL], c); signals.push(o[SIGNAL]); return c.signal; }
    return deep ? Object.fromEntries(Object.entries(o).map(([k, x]) => [k, this.unpack(x, false, signals)])) : v;
  }

  private async receive(m: Message) {
    if (m.t === 'abort') { this.signals.get(m.signal)?.abort(); return; }
    if (m.t === 'done') {
      const w = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) w?.reject(Object.assign(new Error(m.error.message), { name: m.error.name }, m.error.fault === undefined ? {} : { fault: m.error.fault })); else w?.resolve(m.value);
      return;
    }
    const signals: number[] = [];
    try {
      let value: unknown;
      // A callback whose call has ended has nobody to tell.
      if (m.t === 'back') value = await this.fns.get(m.fn)?.(...m.args);
      else {
        const fn = this.api && Object.hasOwn(this.api, m.op) ? this.api[m.op] : undefined;
        if (typeof fn !== 'function') throw new Error(`No such call: ${m.op}`);
        value = await fn(...m.args.map((a) => this.unpack(a, true, signals)));
      }
      this.post({ t: 'done', id: m.id, value }, [value]);
    } catch (e) {
      const error: Failure = { message: e instanceof Error ? e.message : String(e), name: e instanceof Error ? e.name : 'Error', ...((e as { fault?: unknown } | null)?.fault === undefined ? {} : { fault: (e as { fault: unknown }).fault }) };
      this.port.postMessage({ t: 'done', id: m.id, error } satisfies Message);
    } finally { for (const s of signals) this.signals.delete(s); }
  }

  close(reason: string) {
    this.closed ??= new Error(reason);
    for (const w of this.waiting.values()) w.reject(this.closed);
    this.waiting.clear(); this.fns.clear();
  }
}

/** Answer `api`'s own methods on `port`. Buffers it returns or passes on are moved, not copied. */
export function expose(port: Port, api: object): void { new Wire(port, true, api as Record<string, unknown>); }

export function remote<T extends object>(port: Port): { api: Remote<T>; close(reason: string): void } {
  const wire = new Wire(port, false);
  // `then` must stay undefined, or awaiting the proxy would call it.
  return { api: new Proxy({}, { get: (_, op) => typeof op === 'string' && op !== 'then' ? (...args: unknown[]) => wire.call(op, args) : undefined }) as Remote<T>, close: (r) => wire.close(r) };
}
