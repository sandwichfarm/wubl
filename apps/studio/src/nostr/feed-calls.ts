/**
 * The account's Nostr session's FEED calls (social.ts spreads them in): the feed and one person's activity, the context
 * of the cards in view, and reacting, commenting and zapping. Reactions and comments on a song card go to its mix.
 */
import { comment as buildComment, reaction, type NostrClient, type NostrEvent, type ParsedEvent } from '@wubl/nostr';
import { lastValueFrom, toArray } from 'rxjs';
import { Directory } from './discover.ts';
import { commentPosition } from './feed-items.ts';
import { readFeed, type FeedList, type FeedRead, type FeedReader } from './feed-read.ts';
import { watchContext, type ItemContext } from './feed-context.ts';
import { paced, until } from './paced.ts';
import { feedZaps, type Sign } from './feed-zaps.ts';
import type { Fetch } from './zap.ts';

export interface Sent { ok: boolean; text: string }
/** FEED's own read, and PROFILE › ACTIVITY's: both can be open at once. */
export type FeedLane = 'feed' | 'person';

const SIGN_IN = { ok: false, text: 'sign in to react or comment' } as const;
const GONE = { ok: false, text: 'it is no longer listed' } as const;
const MAX_CONTEXT = 60, MAX_COMMENT = 2000;

export interface FeedCallOptions { client: NostrClient; owner: string | null; pace: number; fetch?: Fetch; onIdle?: () => void }

export function feedCalls(o: FeedCallOptions) {
  const { client, owner, pace } = o;
  const fetch: Fetch = o.fetch ?? ((url, init) => globalThis.fetch(url, { ...init, redirect: 'error', credentials: 'omit' }));
  const lanes = new Map<FeedLane, FeedReader & { end(): void }>();
  const dir = new Directory(client);
  let stopContext = () => {}, restartContext = () => {};

  const find = <T>(get: (l: FeedReader) => T | undefined) => { for (const l of lanes.values()) { const v = get(l); if (v) return v; } return undefined; };
  const entry = (key: string) => find((l) => l.entry(key));
  /** The event a card's reactions, comments and zaps go to. */
  const target = (key: string): ParsedEvent | undefined => { const i = find((l) => l.item(key)); return i && entry(i.target); };
  const zaps = feedZaps({ client, owner, dir, target, fetch });
  const closeLane = (lane: FeedLane) => { lanes.get(lane)?.end(); lanes.delete(lane); };
  const publishOwn = async (signed: NostrEvent): Promise<Sent> => {
    try {
      const results = await lastValueFrom(client.publish(signed).pipe(toArray()));
      const accepted = results.filter((r) => r.status === 'accepted').length;
      if (accepted) restartContext();
      return accepted ? { ok: true, text: `sent · ${accepted} of ${results.length} relays` } : { ok: false, text: `no relay took it · ${results.length} asked` };
    } catch (e) { return { ok: false, text: e instanceof Error ? e.message.slice(0, 120) : 'not sent' }; }
  };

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
      stopContext();
      o.onIdle?.();
    },

    /** Follow the reactions, zaps and comments of the cards in view until the next call. */
    feedContext(keys: string[], onContext: (c: ItemContext[]) => unknown): Promise<void> {
      stopContext();
      const { ended, end } = until();
      const targets = new Map<string, ParsedEvent[]>();
      for (const key of keys.slice(0, MAX_CONTEXT)) {
        const i = find((l) => l.item(key));
        const es = [i && entry(i.target), i?.song && i.song !== i.target ? entry(i.song) : undefined].filter((e): e is ParsedEvent => !!e);
        if (es.length) targets.set(key, es);
      }
      let w: ReturnType<typeof watchContext> | null = null;
      const send = paced(pace, () => w && onContext(w.contexts()));
      const watch = w = watchContext(client, owner, targets, dir, () => send());
      restartContext = watch.restart;
      stopContext = () => { send.stop(); watch.stop(); stopContext = restartContext = () => {}; end(); };
      send();
      return ended;
    },

    async react(key: string, sign: Sign): Promise<Sent> {
      if (!owner) return SIGN_IN;
      const t = target(key);
      return t ? publishOwn(await sign(reaction(owner, t.event))) : GONE;
    },
    /** `position`: seconds into the mix, or undefined for the whole song. */
    async comment(key: string, text: string, position: number | undefined, sign: Sign): Promise<Sent> {
      if (!owner) return SIGN_IN;
      const body = text.trim(), t = target(key);
      if (!body) return { ok: false, text: 'write something first' };
      if (!t) return GONE;
      const at = position === undefined ? undefined : commentPosition(position, (t.data as { duration?: number }).duration);
      return publishOwn(await sign(buildComment(owner, t.event, body.slice(0, MAX_COMMENT), at === undefined ? {} : { position: at })));
    },
    ...zaps.calls,
  };
  const stop = () => {
    for (const lane of [...lanes.keys()]) closeLane(lane);
    stopContext();
    zaps.stop();
    dir.close();
  };
  return { calls, entry, stop };
}
