/**
 * The account's Nostr session's FEED calls (social.ts spreads them in): the feed and one person's activity, the context
 * of the cards in view, and reacting, commenting and zapping. Reactions and comments on a song card go to its mix.
 */
import type { NostrClient, ParsedEvent } from '@wubl/nostr';
import { Directory, loadTarget, type Target } from './discover.ts';
import { readFeed, type FeedList, type FeedRead, type FeedReader } from './feed-read.ts';
import { watchContext, type ItemContext } from './feed-context.ts';
import { paced, until } from './paced.ts';
import { feedZaps } from './feed-zaps.ts';
import { feedPosts } from './feed-posts.ts';
import type { Fetch } from './zap.ts';
import { typeOf } from './feed-items.ts';

/** FEED's own read, and PROFILE › ACTIVITY's: both can be open at once. */
export type FeedLane = 'feed' | 'person';

const MAX_CONTEXT = 60;

export interface FeedCallOptions { client: NostrClient; owner: string | null; pace: number; fetch?: Fetch; onIdle?: () => void }

export function feedCalls(o: FeedCallOptions) {
  const { client, owner, pace } = o;
  const fetch: Fetch = o.fetch ?? ((url, init) => globalThis.fetch(url, { ...init, redirect: 'error', credentials: 'omit' }));
  const lanes = new Map<FeedLane, FeedReader & { end(): void }>();
  const dir = new Directory(client);
  /** Each lane follows its own cards' context, so FEED and PROFILE › ACTIVITY don't replace each other's. */
  const contexts = new Map<FeedLane, { stop(): void; restart(): void }>();
  const stopContext = (lane: FeedLane) => { contexts.get(lane)?.stop(); };

  const find = <T>(get: (l: FeedReader) => T | undefined) => { for (const l of lanes.values()) { const v = get(l); if (v) return v; } return undefined; };
  const entry = (key: string) => find((l) => l.entry(key));
  const item = (key: string) => find((l) => l.item(key));
  /** The event a card's reactions, comments and zaps go to. */
  const target = (key: string): ParsedEvent | undefined => { const i = item(key); return i && entry(i.target); };
  const zaps = feedZaps({ client, owner, dir, target, fetch });
  const posts = feedPosts({ client, owner, item, entry, sent: () => { for (const c of contexts.values()) c.restart(); } });
  const closeLane = (lane: FeedLane) => { lanes.get(lane)?.end(); lanes.delete(lane); stopContext(lane); };

  const calls = {
    /** Read FEED (or, with `author`, one person's activity) until the next call on its lane or `closeFeed`. */
    feed(ask: FeedRead, onView: (v: FeedList) => unknown): Promise<void> {
      const lane: FeedLane = ask.author ? 'person' : 'feed';
      closeLane(lane);
      const { ended, end } = until();
      let r: FeedReader | null = null;
      const send = paced(pace, () => r && onView(r.view()));
      const read = r = readFeed(client, owner, ask, () => send());
      lanes.set(lane, { ...read, end: () => { send.stop(); read.stop(); end(); } });
      send();
      return ended;
    },
    closeFeed(lane: FeedLane = 'feed') {
      closeLane(lane);
      if (lanes.size) return;
      zaps.stop();
      o.onIdle?.();
    },

    /** Follow the reactions, zaps and comments of the cards in view until the next call on the same lane. */
    feedContext(keys: string[], onContext: (c: ItemContext[]) => unknown, lane: FeedLane = 'feed'): Promise<void> {
      stopContext(lane);
      const { ended, end } = until();
      const targets = new Map<string, ParsedEvent[]>();
      for (const key of keys.slice(0, MAX_CONTEXT)) {
        const i = item(key);
        // A song card counts its song and its mix; a stems or mix row only itself.
        const es = [i && entry(i.target), i?.type === 'songs' && i.song !== i.target ? entry(i.song ?? '') : undefined].filter((e): e is ParsedEvent => !!e);
        if (es.length) targets.set(key, es);
      }
      let w: ReturnType<typeof watchContext> | null = null;
      const send = paced(pace, () => w && onContext(w.contexts()));
      const watch = w = watchContext(client, owner, targets, dir, () => send());
      const mine = { restart: watch.restart, stop: () => { send.stop(); watch.stop(); if (contexts.get(lane) === mine) contexts.delete(lane); end(); } };
      contexts.set(lane, mine);
      send();
      return ended;
    },

    /** A module card's LOAD address, as DISCOVER's ADD builds it: null for anything else. */
    feedTarget(key: string): Target | null {
      const e = entry(key);
      return e && typeOf(e.event.kind) === 'modules' ? loadTarget({ entry: e, source: '' }, dir.writeRelays(e.event.pubkey)) : null;
    },

    ...posts,
    ...zaps.calls,
  };
  const stop = () => {
    for (const lane of [...lanes.keys()]) closeLane(lane);
    for (const c of [...contexts.values()]) c.stop();
    zaps.stop();
    dir.close();
  };
  return { calls, entry, stop };
}
