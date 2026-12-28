import { localKind } from '../module-kind.ts';
import { store, type KV, type Readable } from './store.ts';

export type RelayStatus = 'accepted' | 'rejected' | 'failed' | 'timeout' | 'pending';
export type ServerStatus = 'present' | 'uploaded' | 'failed' | 'pending';

/** What one account has published for one local asset. */
export interface LedgerRecord {
  coordinate: string;
  eventId: string;
  /** sha256 of the asset's canonical content when it was published. */
  contentHash: string;
  publishedAt: number;
  relays: Record<string, { status: RelayStatus; message?: string }>;
  /** Per Blossom server, the status of each file (by sha256). */
  servers: Record<string, Record<string, ServerStatus>>;
  /** Relay or server URLs whose failures the owner chose to ignore. */
  ignored: string[];
  /** An unlisted song's link parts. The key is only ever kept in this browser. */
  link?: { key: string; relays: string[] };
}

export type LedgerState = Readonly<Record<string, LedgerRecord>>;

/** Local asset keys: `song:<projectId>`, `module:sha256:<hex>`, `sample:<id>`, `preset:<moduleKind>:<NAME>`, `clip:<projectId>:<clipId>`. */
export const assetKey = {
  song: (projectId: string) => 'song:' + projectId,
  module: (sha: string, binding?: Parameters<typeof localKind>[1]) => 'module:' + localKind(sha, binding),
  sample: (id: string) => 'sample:' + id,
  preset: (moduleKind: string, name: string) => 'preset:' + moduleKind + ':' + name,
  clip: (projectId: string, clipId: string) => 'clip:' + projectId + ':' + clipId,
};

/** An unlisted song's record is apart from its public one: a project can have both out. */
export const unlistedKey = (songKey: string) => 'unlisted:' + songKey;
/** The ledger key of what a project last published. */
export function lastSongKey(projectId: string, ledger: LedgerState): string {
  const open = assetKey.song(projectId), secret = unlistedKey(open);
  return ledger[secret] && ledger[secret].publishedAt > (ledger[open]?.publishedAt ?? -1) ? secret : open;
}

const okRelay = (s: RelayStatus) => s === 'accepted';
const okServer = (s: ServerStatus) => s === 'present' || s === 'uploaded';

export interface Outcome {
  outcome: 'published' | 'partial' | 'failed';
  /** Targets that failed and were not ignored. */
  failing: string[];
}

/** PUBLISHED: every target took it (or failures were ignored). PARTIAL: ≥1 relay and every file on ≥1 server. FAILED otherwise. */
export function outcomeOf(record: Pick<LedgerRecord, 'relays' | 'servers' | 'ignored'>): Outcome {
  const relays = Object.entries(record.relays);
  const anyRelay = relays.some(([, r]) => okRelay(r.status));
  const files = new Set<string>();
  for (const per of Object.values(record.servers)) for (const sha of Object.keys(per)) files.add(sha);
  const everyFile = [...files].every(sha => Object.values(record.servers).some(per => per[sha] && okServer(per[sha]!)));
  const failing = new Set<string>();
  for (const [url, r] of relays) if (!okRelay(r.status) && !record.ignored.includes(url)) failing.add(url);
  for (const [url, per] of Object.entries(record.servers)) {
    if (Object.values(per).some(s => !okServer(s)) && !record.ignored.includes(url)) failing.add(url);
  }
  if (!anyRelay || !everyFile) return { outcome: 'failed', failing: [...failing] };
  return { outcome: failing.size ? 'partial' : 'published', failing: [...failing] };
}

/** Per-account record of published assets, persisted as one value per pubkey. */
export class Ledger implements Readable<LedgerState> {
  readonly pubkey: string;
  private readonly storage: KV;
  private readonly state = store<LedgerState>({});
  private saving: Promise<void> = Promise.resolve();

  constructor(pubkey: string, storage: KV) {
    this.pubkey = pubkey;
    this.storage = storage;
  }

  get storageKey() { return 'nostr-ledger:' + this.pubkey; }
  getState() { return this.state.getState(); }
  subscribe(fn: (value: LedgerState) => void) { return this.state.subscribe(fn); }
  get(key: string): LedgerRecord | undefined { return this.state.getState()[key]; }

  async load(): Promise<this> {
    const raw = await this.storage.get(this.storageKey);
    this.state.set(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as LedgerState : {});
    // Backfill the device index with what this account published before the index existed.
    if (Object.keys(this.state.getState()).length) { this.saving = this.saving.then(() => this.index()).catch(() => {}); await this.saving; }
    return this;
  }

  /** Storage key of the device index: every asset key any account on this device has a record for (append-only). */
  static readonly deviceKey = 'nostr-ledger-device';

  /** Asset keys some account signed in on this device has published (read while signed out; see derive.ts `signedOutState`). */
  static async deviceKeys(storage: Pick<KV, 'get'>): Promise<Set<string>> {
    const raw = await storage.get(Ledger.deviceKey);
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []);
  }

  private async index() {
    const known = await Ledger.deviceKeys(this.storage);
    const before = known.size;
    for (const k of Object.keys(this.state.getState())) known.add(k);
    if (known.size !== before) await this.storage.set(Ledger.deviceKey, [...known]);
  }

  /** Serialised so concurrent writes cannot reorder. */
  private persist() {
    const snapshot = this.state.getState();
    this.saving = this.saving.then(() => this.storage.set(this.storageKey, snapshot)).then(() => this.index()).catch(() => {});
    return this.saving;
  }

  put(key: string, record: LedgerRecord) {
    this.state.update(s => ({ ...s, [key]: structuredClone(record) }));
    return this.persist();
  }

  async update(key: string, fn: (record: LedgerRecord) => LedgerRecord) {
    const current = this.get(key);
    if (!current) return;
    await this.put(key, fn(structuredClone(current)));
  }

  /** Ignore the currently failing targets (or the given ones). PARTIAL becomes PUBLISHED. */
  ignore(key: string, targets?: string[]) {
    return this.update(key, r => ({ ...r, ignored: [...new Set([...r.ignored, ...(targets ?? outcomeOf(r).failing)])] }));
  }

  remove(key: string) {
    this.state.update(s => { const { [key]: _, ...rest } = s; return rest; });
    return this.persist();
  }

  flush() { return this.saving; }
}
