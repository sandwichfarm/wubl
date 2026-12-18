/**
 * DISCOVER's feed model, framework-free: a keyed, slotted list over `NostrClient.discover`, kind filters with
 * counts, relay progress, trust labels from the local catalogue, and the pure mappings the window's actions
 * need (which address LOAD gets, which module a preset belongs to). Loaded lazily with the window.
 * Discovery only finds: LOAD still verifies the author's signature and every file hash.
 */
import {
  authorInfo, browse, byCoordinate, kinds, presetsFor, supportedImplementations,
  type Coverage, type FeedChange, type NostrClient, type ParsedEvent, type Row,
} from '@wubl/nostr';
import { decode, naddrEncode, npubEncode } from 'nostr-tools/nip19';
import type { Subscription } from 'rxjs';
import { profileOf, type Profile } from './profile.ts';

export type Source = 'following' | 'network' | 'global';
export type KindFilter = 'everything' | 'modules' | 'presets' | 'songs' | 'samples' | 'clips' | 'packs';

export const KIND_FILTERS: readonly { id: KindFilter; label: string; kinds: readonly number[] }[] = [
  { id: 'everything', label: 'EVERYTHING', kinds: [] },
  { id: 'modules', label: 'MODULES', kinds: [kinds.module, kinds.manifest] },
  { id: 'presets', label: 'PRESETS', kinds: [kinds.preset] },
  { id: 'songs', label: 'SONGS', kinds: [kinds.song] },
  { id: 'samples', label: 'SAMPLES', kinds: [kinds.sample] },
  { id: 'clips', label: 'CLIPS', kinds: [kinds.clip] },
  { id: 'packs', label: 'PACKS', kinds: [kinds.pack] },
];
/** Every kind DISCOVER asks for: one subscription, filtered by kind locally so every count stays live. */
export const DISCOVER_KINDS: number[] = KIND_FILTERS.flatMap((k) => [...k.kinds]);

export function groupOf(kind: number): KindFilter | null {
  return KIND_FILTERS.find((k) => k.id !== 'everything' && k.kinds.includes(kind))?.id ?? null;
}

export type TrustKind = 'you' | 'followed' | 'hops' | 'unknown';
export interface TrustLabel { kind: TrustKind; text: string; n: number }

export interface DiscoverRow {
  key: string;
  slot: number;
  score: number;
  kind: number;
  group: KindFilter;
  title: string;
  subtitle: string;
  pubkey: string;
  author: string;
  /** The author's kind 0 picture (https), if any. */
  picture?: string;
  trust: TrustLabel;
  createdAt: number;
  source: string;
  entry: ParsedEvent;
}

export interface Progress {
  /** People whose outboxes this source reads: follows, or follows + their follows. */
  people: number;
  /** People at least one of whose relays has answered. */
  reached: number;
  /** Relays asked so far. Groups of them are read in turn, so this grows until everyone is reached. */
  relays: number;
  answered: number;
  slow: number;
  done: boolean;
}

export interface FeedView {
  rows: DiscoverRow[];
  counts: Record<KindFilter, number>;
  progress: Progress;
  needsAccount: boolean;
  error: string | null;
}

const shortNpub = (pk: string) => { try { const n = npubEncode(pk); return `${n.slice(0, 9)}…${n.slice(-4)}`; } catch { return pk.slice(0, 8); } };
const latest = (events: ParsedEvent[]) => events.reduce<ParsedEvent | undefined>((a, b) => !a || b.event.created_at > a.event.created_at ? b : a, undefined);
const str = (v: unknown, max = 64) => typeof v === 'string' && v.trim() && v.length <= 512 ? v.trim().slice(0, max) : undefined;

/** `kind:pubkey:d`, or null. */
export function parseCoordinate(c: string): { kind: number; pubkey: string; d: string } | null {
  const m = /^(\d+):([0-9a-f]{64}):(.*)$/.exec(c);
  return m ? { kind: Number(m[1]), pubkey: m[2]!, d: m[3]! } : null;
}

/** Read-only views of the catalogue: profiles, contact lists and write relays. */
export class Directory {
  /** Views rebuild as relays answer. Look each list up once, until the catalogue gets a newer one. */
  private readonly seen = new Map<string, ParsedEvent | undefined>();
  private readonly sub: Subscription;
  constructor(private readonly client: NostrClient) {
    this.sub = client.catalog.changes$.subscribe((c) => {
      this.seen.delete(c.type === 'put' ? `${c.entry.event.kind}:${c.entry.event.pubkey}` : c.key.replace(/:$/, ''));
    });
  }
  close(): void { this.sub.unsubscribe(); this.seen.clear(); }
  private latest(kind: number, pubkey: string) {
    const key = `${kind}:${pubkey}`;
    if (!this.seen.has(key)) this.seen.set(key, latest(this.client.catalog.query([{ kinds: [kind], authors: [pubkey] }]).filter((p) => p.event.pubkey === pubkey)));
    return this.seen.get(key);
  }
  follows(pubkey: string): Set<string> {
    const f = this.latest(kinds.follows, pubkey);
    return new Set(f ? f.event.tags.filter((t) => t[0] === 'p' && /^[0-9a-f]{64}$/.test(t[1] ?? '')).map((t) => t[1]!) : []);
  }
  writeRelays(pubkey: string): string[] {
    const r = this.latest(kinds.relays, pubkey);
    return r ? [...new Set(r.event.tags.filter((t) => t[0] === 'r' && t[1] && (!t[2] || t[2] === 'write')).map((t) => t[1]!))] : [];
  }
  /** Kind 0, as parsed by the package: a bounded display name and an https picture. */
  profile(pubkey: string): Profile { return profileOf(this.latest(kinds.profile, pubkey)?.data); }
  /** Display name from kind 0 (untrusted text: trimmed and bounded), or null. */
  name(pubkey: string): string | null { return this.profile(pubkey).name ?? null; }
  picture(pubkey: string): string | undefined { return this.profile(pubkey).picture; }
  label(pubkey: string): string { return this.name(pubkey) ?? `anon · ${shortNpub(pubkey)}`; }
}

/**
 * Who someone is to the owner: you, followed, "N follow them" (N of the owner's follows list them), or unknown.
 * The package's trust score caps the second hop, so the count comes from the follows' own contact lists.
 */
export class TrustGraph {
  readonly follows: Set<string>;
  readonly hops = new Map<string, number>();
  constructor(dir: Directory, readonly owner: string | null) {
    this.follows = owner ? dir.follows(owner) : new Set();
    for (const f of this.follows) for (const g of dir.follows(f)) {
      if (g !== owner && !this.follows.has(g)) this.hops.set(g, (this.hops.get(g) ?? 0) + 1);
    }
  }
  label(pubkey: string): TrustLabel {
    if (pubkey === this.owner) return { kind: 'you', text: 'YOU', n: 0 };
    if (this.follows.has(pubkey)) return { kind: 'followed', text: 'FOLLOWED', n: 0 };
    const n = this.hops.get(pubkey) ?? 0;
    return n ? { kind: 'hops', text: `${n} FOLLOW${n === 1 ? 'S' : ''} THEM`, n } : { kind: 'unknown', text: 'UNKNOWN', n: 0 };
  }
  /** Sort weight: you and follows first, then by how many follows vouch for them. */
  rank(pubkey: string): number {
    const l = this.label(pubkey);
    return l.kind === 'you' ? 3000 : l.kind === 'followed' ? 2000 : l.n;
  }
}

function describe(entry: ParsedEvent): { title: string; subtitle: string } {
  const data = entry.data as Record<string, unknown> & { family: string };
  const title = str(data.title, 80) ?? str(data.d, 80) ?? 'untitled';
  const bits: string[] = [];
  const role = str(data.role, 16);
  const type = data.family === 'manifest' ? 'module' : str(data.type, 16);
  if (role) bits.push(role); else if (type) bits.push(type);
  if (str(data.subtype, 16) && data.subtype !== role) bits.push(String(data.subtype));
  const desc = str(data.description, 120);
  if (desc) bits.push(desc.split('\n')[0]!.toLowerCase());
  return { title, subtitle: bits.join(' · ') };
}

/** Manifests (35129) a visible module listing (33570) already points at as its nip5d implementation. */
function listedManifests(entries: Iterable<ParsedEvent>): Set<string> {
  const out = new Set<string>();
  for (const e of entries) {
    if (e.event.kind !== kinds.module) continue;
    const impls = (e.data as { implementations?: { format: string; ref: string }[] }).implementations ?? [];
    for (const i of supportedImplementations(impls)) if (parseCoordinate(i.ref)) out.add(i.ref);
  }
  return out;
}

export interface FeedOptions {
  client: NostrClient;
  owner: string | null;
  live?: boolean;
  /** Called after changes; the UI batches these into one update per frame. */
  notify?: () => void;
  /** A live feed counts as settled once everyone was read, or after this long at most (default: the client's request timeout). */
  capMs?: number;
}

export class DiscoverFeed {
  readonly rows = new Map<string, Row>();
  private coverage: Coverage | null = null;
  readonly dir: Directory;
  source: Source = 'following';
  kind: KindFilter = 'everything';
  facets: string[] = [];
  text = '';
  needsAccount = false;
  error: string | null = null;
  done = false;
  private sub: Subscription | null = null;
  private cap: ReturnType<typeof setTimeout> | undefined;
  /** Trust graph and names, rebuilt only when the directory or a profile read brings something new. */
  private graph: TrustGraph | null = null;
  private names = new Map<string, string>();
  private invalidate = () => { this.graph = null; this.names.clear(); this.o.notify?.(); };
  private profiles: Subscription[] = [];
  private asked = new Set<string>();

  constructor(private readonly o: FeedOptions) { this.dir = new Directory(o.client); }

  get client() { return this.o.client; }
  get owner() { return this.o.owner; }

  /** (Re)start the read for the current source, facets and text. Kind filtering is local. */
  start(): void {
    this.stop();
    this.rows.clear();
    this.coverage = null;
    this.error = null;
    this.done = false;
    this.needsAccount = this.source !== 'global' && !this.o.owner;
    if (this.needsAccount) { this.done = true; this.o.notify?.(); return; }
    this.loadDirectory();
    let query;
    try { query = browse({ kinds: DISCOVER_KINDS, facets: this.facets.length ? this.facets : undefined, text: this.text || undefined }); }
    catch (e) { this.error = e instanceof Error ? e.message : String(e); this.done = true; this.o.notify?.(); return; }
    if (this.o.live) this.cap = setTimeout(() => this.settle(), this.o.capMs ?? this.o.client.settings.timeoutMs);
    // GLOBAL is everything the other tabs find, plus strangers: your people's own relays are read there too.
    const sources: Source[] = this.source === 'global' && this.o.owner ? ['global', 'network'] : [this.source];
    this.sub = this.o.client.discover(query, { sources, live: this.o.live ?? false, coverage: (c) => {
      this.coverage = c;
      if (c.done && this.o.live) this.settle();
      this.o.notify?.();
    } }).subscribe({
      next: (c) => this.apply(c),
      error: (e: unknown) => { this.error = e instanceof Error ? e.message : String(e); this.done = true; this.o.notify?.(); },
      complete: () => { this.done = true; this.fetchProfiles(); this.o.notify?.(); },
    });
    this.o.notify?.();
  }

  stop(): void {
    this.sub?.unsubscribe();
    this.sub = null;
    clearTimeout(this.cap);
  }

  /** A live read never completes: it is settled once every group of relays has been read, or at the cap. */
  private settle(): void {
    clearTimeout(this.cap);
    if (this.done) return;
    this.done = true;
    this.fetchProfiles();
    this.o.notify?.();
  }

  close(): void {
    this.stop();
    this.dir.close();
    for (const s of this.profiles) s.unsubscribe();
    this.profiles = [];
  }

  apply(change: FeedChange): void {
    if (change.type === 'relay') return;
    if (change.type === 'remove') this.rows.delete(change.key);
    else this.rows.set(change.row.key, change.row);
    this.o.notify?.();
  }

  /**
   * The owner's follow list and relay list, then their follows' profiles, follow lists and relay lists, into
   * the catalogue: trust labels and the outbox relay count read them there. Once per feed.
   */
  loadDirectory(): void {
    const owner = this.o.owner;
    if (!owner || this.directory !== 'idle') return;
    this.directory = 'loading';
    const mine = { filters: [{ kinds: [kinds.follows, kinds.relays, kinds.profile], authors: [owner] }] };
    this.profiles.push(this.o.client.discover(mine).subscribe({
      error: () => { this.directory = 'done'; this.invalidate(); },
      complete: () => {
        this.graph = null;
        const follows = [...this.dir.follows(owner)];
        if (!follows.length) { this.directory = 'done'; this.invalidate(); return; }
        for (const f of follows) this.asked.add(f);
        const info = authorInfo(follows);
        const query = { filters: info.filters.map((f) => ({ ...f, kinds: [...(f.kinds ?? []), kinds.follows] })) };
        this.profiles.push(this.o.client.discover(query).subscribe({
          next: this.invalidate,
          error: () => { this.directory = 'done'; this.invalidate(); },
          complete: () => { this.directory = 'done'; this.invalidate(); },
        }));
      },
    }));
  }
  directory: 'idle' | 'loading' | 'done' = 'idle';

  /** Ask for profiles (and relay lists) of authors not asked about yet: one read per batch. */
  fetchProfiles(): void {
    const want = [...new Set([...this.rows.values()].map((r) => r.entry.event.pubkey))].filter((pk) => !this.asked.has(pk));
    if (!want.length) return;
    for (const pk of want) this.asked.add(pk);
    this.profiles.push(this.o.client.discover(authorInfo(want)).subscribe({ next: this.invalidate, error: () => {} }));
  }

  view(): FeedView {
    const graph = this.graph ??= new TrustGraph(this.dir, this.o.owner);
    const name = (pk: string) => { let n = this.names.get(pk); if (n === undefined) { n = this.dir.label(pk); this.names.set(pk, n); } return n; };
    const entries = [...this.rows.values()];
    const hidden = listedManifests(entries.map((r) => r.entry));
    const counts = Object.fromEntries(KIND_FILTERS.map((k) => [k.id, 0])) as Record<KindFilter, number>;
    const all: DiscoverRow[] = [];
    for (const r of entries) {
      const e = r.entry.event;
      const group = groupOf(e.kind);
      if (!group || (e.kind === kinds.manifest && hidden.has(r.key))) continue;
      counts[group]++;
      counts.everything++;
      const { title, subtitle } = describe(r.entry);
      all.push({ key: r.key, slot: r.slot, score: r.trust, kind: e.kind, group, title, subtitle, pubkey: e.pubkey,
        author: e.pubkey === this.o.owner ? 'you' : name(e.pubkey), picture: this.dir.picture(e.pubkey), trust: graph.label(e.pubkey),
        createdAt: e.created_at, source: r.source, entry: r.entry });
    }
    const rows = all.filter((r) => this.kind === 'everything' || r.group === this.kind)
      .sort((a, b) => graph.rank(b.pubkey) - graph.rank(a.pubkey) || b.score - a.score || b.createdAt - a.createdAt || a.slot - b.slot);
    return { rows, counts, progress: this.progress(), needsAccount: this.needsAccount, error: this.error };
  }

  private progress(): Progress {
    const { people = 0, reached = 0, relays = 0, answered = 0 } = this.coverage ?? {};
    // Settled: every relay that hasn't answered by now counts as slow.
    return { people, reached, relays, answered, slow: this.done ? relays - answered : 0, done: this.done };
  }
}

// ---------------------------------------------------------------- detail

export interface PresetLine { key: string; name: string; by: string; picture?: string; entry: ParsedEvent }
export interface Detail {
  foundOn: number;
  /** The author's write relays (kind 10002); 0 when unknown. */
  ofRelays: number;
  reports: number;
  usedBy: number;
  presets: PresetLine[];
  checked: boolean;
}

/** The coordinate presets of this module point at (the listing, and its manifest), or []. */
export function moduleCoordinates(entry: ParsedEvent): string[] {
  if (entry.event.kind === kinds.manifest) return [entry.key];
  if (entry.event.kind !== kinds.module) return [];
  const impls = (entry.data as { implementations?: { format: string; ref: string }[] }).implementations ?? [];
  return [entry.key, ...supportedImplementations(impls).map((i) => i.ref).filter((r) => parseCoordinate(r))];
}

/**
 * Everything the detail pane shows beyond the row: how many of the author's relays have it, reports from
 * people you trust, followed people who built on it, and presets for a module. Unsubscribe to stop.
 */
export function watchDetail(client: NostrClient, row: DiscoverRow, owner: string | null, update: (d: Detail) => void): () => void {
  const dir = new Directory(client);
  const d: Detail = { foundOn: 0, ofRelays: dir.writeRelays(row.pubkey).length, reports: 0, usedBy: 0, presets: [], checked: false };
  const graph = () => new TrustGraph(dir, owner);
  const found = new Set<string>();
  const presets = new Map<string, ParsedEvent>();
  const emit = () => {
    const g = graph();
    d.ofRelays = dir.writeRelays(row.pubkey).length;
    d.presets = [...presets.values()].map((p) => {
      const l = g.label(p.event.pubkey);
      const name = dir.name(p.event.pubkey);
      const who = p.event.pubkey === owner ? (name ? `${name} · you` : 'you') : dir.label(p.event.pubkey);
      return { key: p.key, entry: p, name: describe(p).title.toUpperCase(), by: l.kind === 'hops' ? `${who} · 2 hops` : who, picture: dir.picture(p.event.pubkey) };
    }).sort((a, b) => g.rank(b.entry.event.pubkey) - g.rank(a.entry.event.pubkey) || a.name.localeCompare(b.name));
    update({ ...d });
  };
  const subs: Subscription[] = [];
  const coordinate = parseCoordinate(row.key) ? row.key : null;
  if (coordinate) {
    subs.push(client.discover(byCoordinate(coordinate)).subscribe({
      next: (c) => {
        if (c.type !== 'relay' || c.phase !== 'results' || c.received <= 0) return;
        // "n of their m relays": count a sighting only on the author's own write relays, when they have a list.
        const theirs = dir.writeRelays(row.pubkey).map(normalRelay);
        if (theirs.length && !theirs.includes(normalRelay(c.relay))) return;
        found.add(normalRelay(c.relay));
        d.foundOn = found.size;
        emit();
      },
      error: () => {}, complete: () => { d.checked = true; emit(); },
    }));
  } else d.checked = true;
  subs.push(client.context(row.entry).subscribe({
    next: (s) => {
      const g = graph();
      d.reports = s.trustedReports.length;
      d.usedBy = new Set(s.related.map((r) => r.event.pubkey).filter((pk) => pk !== row.pubkey && (pk === owner || g.follows.has(pk)))).size;
      emit();
    },
    error: () => {},
  }));
  const coords = moduleCoordinates(row.entry);
  if (coords.length) {
    // One read: the wubl relay set and (signed in) your follows' and their follows' own outboxes.
    subs.push(client.discover(presetsFor(...coords), { sources: owner ? ['global', 'network'] : ['global'] }).subscribe({
      next: (c) => {
        if (c.type === 'relay') return;
        if (c.type === 'remove') presets.delete(c.key); else presets.set(c.row.key, c.row.entry);
        emit();
      },
      error: () => {},
      // Names and pictures of the people who made them: one read for those not in the catalogue yet.
      complete: () => {
        const want = [...new Set([...presets.values()].map((p) => p.event.pubkey))].filter((pk) => !dir.name(pk));
        if (want.length) subs.push(client.discover(authorInfo(want)).subscribe({ next: emit, error: () => {} }));
      },
    }));
  }
  emit();
  return () => { dir.close(); subs.forEach((s) => s.unsubscribe()); };
}

// ---------------------------------------------------------------- actions

export type Target = { ok: true; address: string } | { ok: false; reason: string };
const relayHint = (r: string | undefined) => r && /^wss?:\/\//.test(r) ? [r] : [];
export const normalRelay = (r: string) => r.trim().toLowerCase().replace(/\/+$/, '');
const hintsOf = (...groups: (string | undefined)[][]) => {
  const out = new Map<string, string>();
  for (const r of groups.flat().flatMap((x) => relayHint(x))) if (!out.has(normalRelay(r))) out.set(normalRelay(r), r);
  return [...out.values()].slice(0, 4);
};

/**
 * What LOAD gets for a discovered module: the naddr of its NIP-5D manifest (35129). A listing (33570) resolves
 * to its nip5d implementation. LOAD fetches it, checks the signature and every file hash, then runs the handshake.
 */
export function loadTarget(row: Pick<DiscoverRow, 'entry' | 'source'>, writeRelays: readonly string[] = []): Target {
  const { event } = row.entry;
  if (event.kind === kinds.manifest) {
    const d = event.tags.find((t) => t[0] === 'd')?.[1] ?? '';
    return { ok: true, address: naddrEncode({ kind: kinds.manifest, pubkey: event.pubkey, identifier: d, relays: hintsOf([...writeRelays], [row.source]) }) };
  }
  if (event.kind !== kinds.module) return { ok: false, reason: 'not a module' };
  const impls = (row.entry.data as { implementations?: { format: string; ref: string; relay?: string }[] }).implementations ?? [];
  const nip5d = supportedImplementations(impls);
  const byAddress = nip5d.map((i) => ({ i, c: parseCoordinate(i.ref) })).find((x) => x.c?.kind === kinds.manifest);
  if (byAddress?.c) {
    const relays = hintsOf([byAddress.i.relay], [...writeRelays], [row.source]);
    return { ok: true, address: naddrEncode({ kind: kinds.manifest, pubkey: byAddress.c.pubkey, identifier: byAddress.c.d, relays }) };
  }
  if (nip5d.some((i) => i.ref.startsWith('sha256:'))) return { ok: false, reason: 'shared by file hash only: loading that is coming soon' };
  return { ok: false, reason: 'no implementation this studio can load' };
}

/**
 * The studio module kinds a preset is for: built-ins by id (`wubl:device:keys` → `keys`), modules written in a studio
 * by their version (`wubl:sha256:<hex>` → `sha256:<hex>`, matching only where that version is loaded), published ones by coordinate.
 */
export function presetModules(entry: ParsedEvent): { builtIn: string[]; local: string[]; coordinates: string[] } {
  const data = entry.data as { external?: string[]; links?: { marker?: string; target: string }[]; preset?: { module?: string } };
  const builtIn = new Set<string>(), local = new Set<string>(), coordinates = new Set<string>();
  const add = (m: string | undefined) => {
    if (!m) return;
    if (m.startsWith('wubl:device:')) builtIn.add(m.slice('wubl:device:'.length));
    else if (/^wubl:sha256:[0-9a-f]{64}$/.test(m)) local.add(m.slice('wubl:'.length));
    else if (parseCoordinate(m)) coordinates.add(m);
  };
  add(data.preset?.module);
  for (const x of data.external ?? []) add(x);
  for (const l of data.links ?? []) if (l.marker === 'module') add(l.target);
  return { builtIn: [...builtIn], local: [...local], coordinates: [...coordinates] };
}

/** A published preset's params, kept only for params the module declares and clamped to their ranges (untrusted input). */
export function presetParams(entry: ParsedEvent, specs: readonly { id: string; min: number; max: number }[]): Record<string, number> {
  const raw = (entry.data as { preset?: { params?: unknown } }).preset?.params;
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const s of specs) {
    const v = (raw as Record<string, unknown>)[s.id];
    if (typeof v === 'number' && Number.isFinite(v)) out[s.id] = Math.min(s.max, Math.max(s.min, v));
  }
  return out;
}

/** Why an item kind can't be opened yet, or null when it can (every kind DISCOVER lists opens; see open.ts). */
export function comingSoon(group: KindFilter | null): string | null {
  return group && KIND_FILTERS.some((k) => k.id === group) ? null : 'opening this kind is coming soon';
}

/** "2h ago", "yesterday", "3d ago", "1w ago", "2mo ago". */
export function ago(seconds: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - seconds);
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 2 * 86400) return 'yesterday';
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  if (s < 30 * 86400) return `${Math.floor(s / (7 * 86400))}w ago`;
  if (s < 365 * 86400) return `${Math.floor(s / (30 * 86400))}mo ago`;
  return `${Math.floor(s / (365 * 86400))}y ago`;
}

/** The `kind:pubkey:d` coordinate a studio module kind (an naddr) stands for, or null for built-ins and local modules. */
export function coordinateOfKind(kind: string): string | null {
  try {
    const n = decode(kind.trim().replace(/^nostr:/, ''));
    return n.type === 'naddr' ? `${n.data.kind}:${n.data.pubkey}:${n.data.identifier}` : null;
  } catch { return null; }
}

/**
 * The manifest coordinates (35129) behind module coordinates: a manifest stands for itself, a listing (33570)
 * for its nip5d implementations, looked up in the catalogue.
 */
export function manifestCoordinates(client: NostrClient, coords: readonly string[]): string[] {
  const out = new Set<string>();
  for (const c of coords) {
    const p = parseCoordinate(c);
    if (!p) continue;
    if (p.kind === kinds.manifest) { out.add(c); continue; }
    if (p.kind !== kinds.module) continue;
    const listing = latest(client.catalog.query(byCoordinate(c).filters).filter((e) => e.key === c));
    if (listing) for (const m of moduleCoordinates(listing)) if (parseCoordinate(m)?.kind === kinds.manifest) out.add(m);
  }
  return [...out];
}

// ---------------------------------------------------------------- pack members

export type MemberAction = 'module' | 'preset' | 'song' | 'sample' | 'clip' | 'pack';
const MEMBER_ACTION: Record<number, MemberAction> = {
  [kinds.module]: 'module', [kinds.manifest]: 'module', [kinds.preset]: 'preset',
  [kinds.song]: 'song', [kinds.sample]: 'sample', [kinds.clip]: 'clip', [kinds.pack]: 'pack',
};
/** What a pack member does from the pack: the same action as its own row in DISCOVER. */
export const memberAction = (entry: Pick<ParsedEvent, 'event'>): MemberAction | null => MEMBER_ACTION[entry.event.kind] ?? null;

/** Nested packs open at most this deep below the selected one. */
export const MAX_PACK_DEPTH = 4;
/** Can `key` open below the trail of packs already open (the selected pack first)? Refuses cycles and depth. */
export function nestPack(trail: readonly string[], key: string): { ok: true } | { ok: false; reason: string } {
  if (trail.includes(key)) return { ok: false, reason: 'already open above: a pack that contains itself' };
  if (trail.length > MAX_PACK_DEPTH) return { ok: false, reason: `packs open at most ${MAX_PACK_DEPTH} deep` };
  return { ok: true };
}
