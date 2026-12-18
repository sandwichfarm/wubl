/**
 * DISCOVER window state. Only types are imported statically: the feed model, `@wubl/nostr` and rxjs load with
 * the window (dynamic import), so the header button costs nothing at startup.
 * Signed in, the account's client reads FOLLOWS, +THEIR FOLLOWS and GLOBAL. Signed out, GLOBAL uses an
 * ownerless client of its own (closed with the window) and FOLLOWS asks to sign in or paste an npub.
 */
import type { NostrClient } from '@wubl/nostr';
import type { Detail, DiscoverFeed, DiscoverRow, FeedView, KindFilter, Source } from './discover.ts';
import { account, nostrClient } from './account.svelte.ts';

export const discoverUi = $state({ open: false });
export const openDiscover = () => { discoverUi.open = true; };
export const closeDiscover = () => { discoverUi.open = false; };
export const toggleDiscover = () => { discoverUi.open = !discoverUi.open; };

type Core = typeof import('./discover.ts');
const EMPTY: FeedView = {
  rows: [], counts: { everything: 0, modules: 0, presets: 0, songs: 0, samples: 0, clips: 0, packs: 0 },
  progress: { people: 0, reached: 0, relays: 0, answered: 0, slow: 0, done: false }, needsAccount: false, error: null,
};

export class DiscoverModel {
  source = $state<Source>('following');
  kind = $state<KindFilter>('everything');
  facets = $state<string[]>([]);
  text = $state('');
  view = $state.raw<FeedView>(EMPTY);
  selected = $state<string | null>(null);
  detail = $state.raw<Detail | null>(null);
  ready = $state(false);

  core: Core | null = null;
  client: NostrClient | null = null;
  private feed: DiscoverFeed | null = null;
  private anon: NostrClient | null = null;
  private owner: string | null = null;
  private frame = 0;
  private stopDetail: (() => void) | null = null;
  private typing: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  /** The catalogue views of the running feed (write relays for LOAD hints). */
  get feedDir() { return this.feed?.dir ?? null; }
  get row(): DiscoverRow | null { return this.view.rows.find((r) => r.key === this.selected) ?? null; }

  /** Connect to the account's client (or an ownerless one) and start the feed. Call again when the account changes. */
  async connect(): Promise<void> {
    this.core ??= await import('./discover.ts');
    const owner = account.pubkey;
    let c = owner ? await nostrClient() : null;
    if (this.closed) return;
    if (!c) {
      const { NostrClient } = await import('@wubl/nostr');
      if (this.closed) return;
      this.anon ??= new NostrClient({});
      c = this.anon;
    }
    if (this.feed && this.client === c && this.owner === (owner ?? null)) return;
    this.feed?.close();
    if (c !== this.anon) { this.anon?.close(); this.anon = null; }
    this.client = c;
    this.owner = c === this.anon ? null : owner ?? null;
    if (!owner && this.source === 'following' && !this.ready) this.source = 'global';
    this.feed = new this.core.DiscoverFeed({ client: c, owner: this.owner, live: true, notify: () => this.schedule() });
    this.ready = true;
    this.restart();
  }

  private restart(): void {
    if (!this.feed) return;
    this.feed.source = this.source;
    this.feed.facets = [...this.facets];
    this.feed.text = this.text.trim();
    this.feed.kind = this.kind;
    this.feed.start();
    this.flush();
  }

  /** At most one view rebuild per frame: relays answer in bursts. */
  private schedule(): void {
    if (this.frame) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f: () => void) => setTimeout(f, 16) as unknown as number;
    this.frame = raf(() => { this.frame = 0; this.flush(); });
  }

  private flush(): void {
    if (!this.feed) return;
    this.view = this.feed.view();
    this.feed.fetchProfiles();
    if (this.selected && !this.view.rows.some((r) => r.key === this.selected)) this.select(null);
    if (!this.selected && this.view.rows[0]) this.select(this.view.rows[0].key);
  }

  setSource(s: Source): void { if (s !== this.source) { this.source = s; this.select(null); this.restart(); } }
  setKind(k: KindFilter): void {
    this.kind = k;
    if (this.feed) { this.feed.kind = k; this.view = this.feed.view(); }
    if (this.row === null) this.select(this.view.rows[0]?.key ?? null);
  }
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
    if (key === this.selected && (key === null || this.stopDetail)) return;
    this.selected = key;
    this.stopDetail?.();
    this.stopDetail = null;
    this.detail = null;
    const row = this.row;
    if (!row || !this.client || !this.core) return;
    this.stopDetail = this.core.watchDetail(this.client, row, this.owner, (d) => { this.detail = d; });
  }

  move(dir: 1 | -1): void {
    const rows = this.view.rows;
    if (!rows.length) return;
    const i = rows.findIndex((r) => r.key === this.selected);
    this.select(rows[Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + dir))]!.key);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.typing);
    this.stopDetail?.();
    this.feed?.close();
    this.feed = null;
    this.anon?.close();
    this.anon = null;
  }
}
