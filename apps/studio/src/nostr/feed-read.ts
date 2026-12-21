/**
 * One FEED read in the account's Nostr session (worker side): DISCOVER's live feed over FEED's query, shaped into cards
 * (feed-items.ts). Comments whose subject was not listed get it fetched by address, a bounded few, so they can name it.
 */
import { authorInfo, byCoordinate, type NostrClient, type ParsedEvent } from '@wubl/nostr';
import type { Subscription } from 'rxjs';
import { DiscoverFeed, type Progress, type Source } from './discover.ts';
import { feedItems, feedQuery, missingRoots, type FeedItem, type FeedPeople } from './feed-items.ts';

/** FOLLOWS, + THEIR FOLLOWS or GLOBAL; or one person's activity (PROFILE › ACTIVITY). */
export interface FeedRead { source: Source; author?: string }
/** The cards, newest first, every type: the window filters them by type. */
export interface FeedList { items: FeedItem[]; progress: Progress; done: boolean; error: string | null }

/** Cards sent at most: the list is read newest first and grows while it is open. */
const MAX_ITEMS = 300;
/** Comment subjects fetched per read at most. */
const MAX_ROOTS = 60;

const isId = (key: string) => /^[0-9a-f]{64}$/.test(key);

/** The newest event at an address or with an id, from the catalogue. */
export function fromCatalog(client: NostrClient, key: string): ParsedEvent | undefined {
  if (isId(key)) return client.catalog.query([{ ids: [key] }])[0];
  try { return client.catalog.query(byCoordinate(key).filters).find((p) => p.key === key); } catch { return undefined; }
}

export function readFeed(client: NostrClient, owner: string | null, ask: FeedRead, notify: () => void) {
  const f = new DiscoverFeed({ client, owner, live: true, notify, query: feedQuery(ask.author) });
  f.source = ask.author ? 'global' : ask.source;
  const asked = new Set<string>(), subs: Subscription[] = [];
  /** Every event a card was made from, by key: what plays, opens or gets a reaction. */
  const shown = new Map<string, ParsedEvent>();
  let last: FeedItem[] = [];
  const lookup = (key: string) => f.rows.get(key)?.entry ?? fromCatalog(client, key);
  const people: FeedPeople = { owner, lookup, label: (pk) => f.dir.label(pk), picture: (pk) => f.dir.picture(pk), lightning: (pk) => !!f.dir.lightning(pk) };

  const fetchRoots = (entries: ParsedEvent[]) => {
    const keys = missingRoots(entries, lookup).filter((k) => !asked.has(k)).slice(0, Math.max(0, MAX_ROOTS - asked.size));
    if (!keys.length) return;
    for (const k of keys) asked.add(k);
    const ids = keys.filter(isId), filters = keys.filter((k) => !isId(k)).flatMap((k) => { try { return byCoordinate(k).filters; } catch { return []; } });
    const authors = keys.flatMap((k) => /^\d+:([0-9a-f]{64}):/.exec(k)?.[1] ?? []);
    subs.push(client.discover({ filters: [...filters, ...ids.length ? [{ ids }] : [], ...authors.length ? authorInfo(authors).filters : []] })
      .subscribe({ next: notify, error: () => { /* a root that cannot be read leaves its comments unnamed */ } }));
  };

  const view = (): FeedList => {
    const entries = [...f.rows.values()].map((r) => r.entry);
    fetchRoots(entries);
    f.fetchProfiles();
    const items = last = feedItems(entries, people).slice(0, MAX_ITEMS);
    shown.clear();
    for (const e of entries) shown.set(e.key, e);
    for (const i of items) {
      const root = i.comment?.root && lookup(i.comment.root.key);
      if (root) shown.set(root.key, root);
    }
    return { items, progress: f.progress(), done: f.done, error: f.error };
  };

  f.start();
  return {
    view,
    /** An event a card was made from. */
    entry: (key: string) => shown.get(key),
    /** A card as last sent. */
    item: (key: string) => last.find((i) => i.key === key),
    dir: f.dir,
    stop() { f.close(); for (const s of subs) s.unsubscribe(); subs.length = 0; shown.clear(); last = []; },
  };
}
export type FeedReader = ReturnType<typeof readFeed>;
