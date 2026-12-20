/**
 * DISCOVER window state. The reading, checking and ranking happen in the account's Nostr session, in a worker
 * (social.ts); this keeps the rows it sends, as patches, and the selected row's detail.
 * Signed in, the account's session reads FOLLOWS, +THEIR FOLLOWS and GLOBAL. Signed out, GLOBAL uses an ownerless
 * session of its own (closed with the window) and FOLLOWS asks to sign in or paste an npub.
 */
import type { FeedView, KindFilter, Source } from './discover.ts';
import type { DetailView, FeedPatch, RowView } from './social.ts';
import type { SocialSession } from './social-client.ts';
import { account, nostrSocial } from './account.svelte.ts';

export const discoverUi = $state({ open: false });
export const openDiscover = () => { discoverUi.open = true; };
export const closeDiscover = () => { discoverUi.open = false; };
export const toggleDiscover = () => { discoverUi.open = !discoverUi.open; };

export type ListView = Omit<FeedView, 'rows'> & { rows: RowView[] };
const EMPTY: ListView = {
  rows: [], counts: { everything: 0, modules: 0, presets: 0, songs: 0, samples: 0, clips: 0, packs: 0 },
  progress: { people: 0, reached: 0, relays: 0, answered: 0, slow: 0, done: false }, needsAccount: false, error: null,
};

/** The open window's model (the e2e build reads its rows: the page holds only those in view). */
export const shown: { model: DiscoverModel | null } = { model: null };

export class DiscoverModel {
  constructor() { shown.model = this; }
  source = $state<Source>('following');
  kind = $state<KindFilter>('everything');
  facets = $state<string[]>([]);
  text = $state('');
  view = $state.raw<ListView>(EMPTY);
  selected = $state<string | null>(null);
  detail = $state.raw<DetailView | null>(null);
  ready = $state(false);

  session = $state.raw<SocialSession | null>(null);
  private anon: SocialSession | null = null;
  private connection = 0;
  private rows = new Map<number, RowView>();
  private at = new Map<string, number>();
  /** Counts reads: a patch of an earlier one is dropped. */
  private read = 0;
  private typing: ReturnType<typeof setTimeout> | undefined;
  private picking: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  get row(): RowView | null { return this.view.rows[this.at.get(this.selected ?? '') ?? -1] ?? null; }
  /** The selected row's place in the list, or -1. */
  get index(): number { void this.view; return this.at.get(this.selected ?? '') ?? -1; }

  /** Connect to the account's session (or an ownerless one) and start reading. Call again when the account changes. */
  async connect(): Promise<void> {
    const owner = account.pubkey, turn = ++this.connection;
    // Drop the previous account's visible rows and pending reads before opening the next session.
    if (this.session) {
      this.read++;
      this.session = null;
      this.anon?.close();
      this.anon = null;
      this.rows.clear();
      this.show(EMPTY);
    }
    let s = owner ? await nostrSocial() : null;
    if (this.closed || turn !== this.connection) return;
    if (!s) {
      const opened = await (await import('./social-client.ts')).openSocial({ owner: null });
      if (this.closed || turn !== this.connection) { opened.close(); return; }
      s = this.anon = opened;
    }
    if (!owner && this.source === 'following' && !this.ready) this.source = 'global';
    this.session = s;
    this.ready = true;
    this.restart();
  }

  private restart(): void {
    const s = this.session, read = ++this.read;
    if (!s) return;
    this.rows.clear();
    this.show({ ...EMPTY, needsAccount: this.source !== 'global' && this.session === this.anon });
    s.discover({ source: this.source, kind: this.kind, facets: [...this.facets], text: this.text.trim() }, (p) => { if (read === this.read) this.apply(p); })
      .catch((e: unknown) => { if (read === this.read && !this.closed) this.show({ ...this.view, error: e instanceof Error ? e.message : String(e) }); });
  }

  private apply({ order, put, ...rest }: FeedPatch): void {
    for (const r of put) this.rows.set(r.slot, r);
    const rows: RowView[] = [];
    for (const slot of order) { const r = this.rows.get(slot); if (r) rows.push(r); }
    this.show({ ...rest, rows });
  }
  private show(view: ListView): void {
    const previous = this.row?.revision;
    this.at = new Map(view.rows.map((r, i) => [r.key, i]));
    this.view = view;
    if (this.selected && !this.at.has(this.selected)) this.select(null);
    // A replacement can keep the selected address but change its files, description and preview.
    else if (this.selected && this.row?.revision !== previous) this.watch(this.selected, true);
    if (!this.selected && view.rows[0]) this.select(view.rows[0].key);
  }

  setSource(s: Source): void { if (s !== this.source) { this.source = s; this.select(null); this.restart(); } }
  setKind(k: KindFilter): void { this.kind = k; void this.session?.kind(k).catch(() => {}); }
  setText(t: string): void {
    this.text = t;
    clearTimeout(this.typing);
    this.typing = setTimeout(() => this.restart(), 350);
  }
  addFacet(f: string): void {
    const v = f.trim().toLowerCase();
    if (!/^[a-z]+:[^\s]{1,64}$/.test(v) || this.facets.includes(v)) return;
    this.facets = [...this.facets, v];
    this.restart();
  }
  removeFacet(f: string): void { this.facets = this.facets.filter((x) => x !== f); this.restart(); }

  select(key: string | null): void {
    if (key === this.selected) return;
    const first = !this.selected;
    this.selected = key;
    this.watch(key, first || !key);
  }
  private watch(key: string | null, immediate: boolean): void {
    this.detail = null;
    clearTimeout(this.picking);
    const read = this.read, revision = this.row?.revision;
    const ask = () => void this.session?.detail(key, (d) => {
      if (read === this.read && this.selected === d.key && this.row?.revision === revision) this.detail = d;
    }).catch(() => {});
    // Holding an arrow key passes many rows: ask relays about the one it stops on.
    if (immediate) ask(); else this.picking = setTimeout(ask, 80);
  }

  move(dir: 1 | -1): void {
    const rows = this.view.rows, i = this.index;
    if (rows.length) this.select(rows[Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + dir))]!.key);
  }

  close(): void {
    this.closed = true;
    if (shown.model === this) shown.model = null;
    this.read++;
    clearTimeout(this.typing);
    clearTimeout(this.picking);
    if (this.anon) this.anon.close(); else void this.session?.closeDiscover().catch(() => {});
    this.anon = this.session = null;
  }
}
