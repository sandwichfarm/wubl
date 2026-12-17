/**
 * Saved conversations, in IndexedDB `wubl-agent`: a small `meta` record per conversation (for the list) and its
 * `body` (what the panel shows and what the model saw) apart, so listing never reads transcripts.
 *
 * Conversations get a budget of their own inside the browser's storage for wubl. Past it, when a write fails for
 * want of space, or when the browser reports wubl's storage nearly full, the least recently used conversations
 * are cleared: never a pinned one and never one that is open. A cleared conversation leaves its title behind so
 * the list can say what went. Modules, projects and samples live in other databases and are never touched here.
 */
import type { RequestRecord } from './usage.ts';
import type { Turn } from './history.ts';
import type { ChatActionRef } from '../chat-actions/registry.ts';

export type Entry =
  | { readonly kind: 'user'; readonly text: string }
  | { readonly kind: 'text'; readonly text: string }
  /** `tokens`: about how many tokens the call's arguments and result add to every later request (estimated from their length). */
  | { readonly kind: 'tool'; readonly name: string; readonly input: unknown; readonly result?: unknown; readonly error?: string; readonly done: boolean; readonly tokens?: number }
  /** `plan`: a ChatGPT plan state the panel shows as a card with its own actions (`model`: the model refused). */
  | { readonly kind: 'error'; readonly text: string; readonly plan?: PlanProblem; readonly model?: string }
  /** A line across the log: the conversation moved to another connection. */
  | { readonly kind: 'note'; readonly text: string }
  /** Something for the musician to decide or do right here (chat-actions/): shown from live state, never sent to the model. */
  | ({ readonly kind: 'action' } & ChatActionRef);

/** ChatGPT plan states that need the person: limit reached, model not on the plan, session ended, plan usage not offered. */
export type PlanProblem = 'limit' | 'model' | 'signin' | 'ineligible';

export interface ConvMeta {
  readonly id: string;
  readonly title: string;
  /** The connection it is set to (the chip under the message box). */
  readonly connection: string | null;
  /** The connection its last message went to. */
  readonly sentWith?: string | null;
  /** Its connection's name, to say which one it was if that connection is deleted. */
  readonly connectionName?: string | null;
  /** The project it was started in (null: an unsaved song). */
  readonly project: string | null;
  readonly projectName: string;
  readonly created: number;
  readonly updated: number;
  /** Last opened or written: what clearing goes by. */
  readonly used: number;
  readonly pinned: boolean;
  readonly messages: number;
  readonly bytes: number;
  /** Lower-case text of the user's messages, for search. */
  readonly search: string;
  /** When it was cleared for space (its body is gone). */
  readonly cleared?: number;
}
export interface ConvBody {
  readonly id: string;
  readonly entries: readonly Entry[];
  readonly history: readonly Turn[];
  /** Every model request, with the entry its reply starts at: the token meters. Absent in conversations saved before them. */
  readonly requests?: readonly RequestRecord[];
}

export interface ConvDB {
  metas(): Promise<ConvMeta[]>;
  body(id: string): Promise<ConvBody | null>;
  /** Meta and body in one transaction (body omitted: meta only). */
  put(meta: ConvMeta, body?: ConvBody): Promise<void>;
  /** Delete the body, and the meta too unless a replacement meta is given. */
  remove(id: string, keep?: ConvMeta): Promise<void>;
}

export type Budget = 10 | 50 | 200 | 'auto';
export const BUDGETS: readonly Budget[] = [10, 50, 200, 'auto'];
export const MB = 1024 * 1024;
const TOMBSTONES = 20;
/** Share of the browser's quota for wubl past which conversations are cleared, and the share to get back under. */
const HIGH = 0.9, LOW = 0.8;

export const bytesOf = (b: ConvBody): number => new Blob([JSON.stringify(b)]).size;
export const titleOf = (text: string): string => { const t = text.replace(/\s+/g, ' ').trim(); return t.length > 60 ? `${t.slice(0, 57)}…` : t || 'New conversation'; };

/**
 * Which conversations to clear so the rest fit in `limit` bytes: least recently used first, never one in `keep`
 * or a pinned one. May not reach the limit when everything left is kept.
 */
export function planClearing(metas: readonly ConvMeta[], limit: number, keep: ReadonlySet<string>): string[] {
  const live = metas.filter((m) => !m.cleared);
  let total = live.reduce((s, m) => s + m.bytes, 0);
  const out: string[] = [];
  for (const m of [...live].filter((m) => !m.pinned && !keep.has(m.id)).sort((a, b) => a.used - b.used)) {
    if (total <= limit) break;
    out.push(m.id);
    total -= m.bytes;
  }
  return out;
}

export interface Cleared { readonly count: number; readonly bytes: number; readonly titles: readonly string[] }
export type Estimate = () => Promise<{ usage: number; quota: number } | null>;
const isQuota = (e: unknown): boolean => e instanceof DOMException && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED');

export class ConvStore {
  constructor(
    private readonly db: ConvDB,
    private readonly budget: () => Budget,
    private readonly estimate: Estimate = browserEstimate,
    private readonly now: () => number = Date.now,
  ) {}

  list(): Promise<ConvMeta[]> { return this.db.metas(); }
  body(id: string): Promise<ConvBody | null> { return this.db.body(id); }
  delete(id: string): Promise<void> { return this.db.remove(id); }
  async update(meta: ConvMeta): Promise<void> { await this.db.put(meta); }

  /**
   * Write a conversation, then keep within the budget and the browser's room. `keep` are the conversations that
   * must not be cleared (the open one, any that are running). Reports what was cleared.
   */
  async save(meta: ConvMeta, body: ConvBody, keep: ReadonlySet<string>): Promise<Cleared> {
    const full = { ...meta, bytes: bytesOf(body) };
    const keepAll = new Set([...keep, meta.id]);
    const cleared: ConvMeta[] = [];
    for (let attempt = 0; ; attempt++) {
      try { await this.db.put(full, body); break; } catch (e) {
        if (!isQuota(e) || attempt > 50) throw e;
        // Out of room: clear the oldest one that may go, and try again.
        const [next] = planClearing(await this.db.metas(), 0, keepAll);
        if (!next) throw e;
        cleared.push(...(await this.clear([next])));
      }
    }
    const metas = await this.db.metas();
    const b = this.budget();
    if (b !== 'auto') cleared.push(...(await this.clear(planClearing(metas, b * MB, keepAll))));
    const est = await this.estimate();
    if (est && est.quota > 0 && est.usage > est.quota * HIGH) {
      const mine = metas.filter((m) => !m.cleared && !cleared.some((c) => c.id === m.id)).reduce((s, m) => s + m.bytes, 0);
      const over = est.usage - est.quota * LOW;
      cleared.push(...(await this.clear(planClearing(metas.filter((m) => !cleared.some((c) => c.id === m.id)), Math.max(0, mine - over), keepAll))));
    }
    return { count: cleared.length, bytes: cleared.reduce((s, m) => s + m.bytes, 0), titles: cleared.map((m) => m.title) };
  }

  /** Clear these conversations (their bodies go; their titles stay as tombstones, the newest few). */
  private async clear(ids: readonly string[]): Promise<ConvMeta[]> {
    if (!ids.length) return [];
    const metas = await this.db.metas();
    const gone: ConvMeta[] = [];
    for (const id of ids) {
      const m = metas.find((x) => x.id === id);
      if (!m || m.cleared) continue;
      await this.db.remove(id, { ...m, cleared: this.now(), search: '' });
      gone.push(m);
    }
    const stones = (await this.db.metas()).filter((m) => m.cleared).sort((a, b) => b.cleared! - a.cleared!);
    for (const s of stones.slice(TOMBSTONES)) await this.db.remove(s.id);
    return gone;
  }
}

export const browserEstimate: Estimate = async () => {
  try { const e = await navigator.storage?.estimate?.(); return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null; } catch { return null; }
};

/** IndexedDB `wubl-agent`. */
export function idbConversations(name = 'wubl-agent'): ConvDB {
  let opened: Promise<IDBDatabase> | null = null;
  const open = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => { for (const s of ['meta', 'body']) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
    req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); opened = null; }; resolve(req.result); };
    req.onerror = () => { opened = null; reject(req.error); };
  }));
  const run = async (stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest | void): Promise<unknown> => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode);
      const req = fn(t);
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onabort = () => reject(t.error ?? new DOMException('aborted', 'AbortError'));
      t.onerror = () => { /* reported through onabort */ };
    });
  };
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  return {
    metas: async () => (await run(['meta'], 'readonly', (t) => t.objectStore('meta').getAll())) as ConvMeta[],
    body: async (id) => ((await run(['body'], 'readonly', (t) => t.objectStore('body').get(id))) as ConvBody | undefined) ?? null,
    put: async (meta, body) => { await run(body ? ['meta', 'body'] : ['meta'], 'readwrite', (t) => { t.objectStore('meta').put(plain(meta), meta.id); if (body) t.objectStore('body').put(plain(body), meta.id); }); },
    remove: async (id, keep) => { await run(['meta', 'body'], 'readwrite', (t) => { t.objectStore('body').delete(id); if (keep) t.objectStore('meta').put(plain(keep), id); else t.objectStore('meta').delete(id); }); },
  };
}

/** An in-memory ConvDB (tests), optionally refusing writes past `room` bytes the way a full disk does. */
export function memoryConversations(room = Infinity): ConvDB & { used(): number } {
  const metas = new Map<string, ConvMeta>(), bodies = new Map<string, ConvBody>();
  const used = () => [...bodies.values()].reduce((s, b) => s + bytesOf(b), 0);
  return {
    used,
    metas: async () => [...metas.values()],
    body: async (id) => bodies.get(id) ?? null,
    put: async (meta, body) => {
      if (body && used() - (bodies.has(meta.id) ? bytesOf(bodies.get(meta.id)!) : 0) + bytesOf(body) > room) throw new DOMException('full', 'QuotaExceededError');
      metas.set(meta.id, meta);
      if (body) bodies.set(meta.id, body);
    },
    remove: async (id, keep) => { bodies.delete(id); if (keep) metas.set(id, keep); else metas.delete(id); },
  };
}
