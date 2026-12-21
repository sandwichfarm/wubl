/**
 * What the account says about a FEED card (feed-calls.ts spreads these in): a reaction, or a comment at a time in the
 * mix. Both go to the exact signed event the card plays (a song card's mix); on a comment card, a reply in its thread.
 */
import { comment as buildComment, reaction, type NostrClient, type NostrEvent, type ParsedEvent, type UnsignedEvent } from '@wubl/nostr';
import { lastValueFrom, toArray } from 'rxjs';
import { commentPosition, type FeedItem } from './feed-items.ts';
import type { Sign } from './feed-zaps.ts';

export interface Sent { ok: boolean; text: string }

const SIGN_IN = { ok: false, text: 'sign in to react or comment' } as const;
const GONE = { ok: false, text: 'it is no longer listed' } as const;
const MAX_COMMENT = 2000;
const line = (e: unknown, otherwise: string) => e instanceof Error ? e.message.slice(0, 120) : otherwise;

export interface PostOptions {
  client: NostrClient;
  owner: string | null;
  item: (key: string) => FeedItem | undefined;
  entry: (key: string) => ParsedEvent | undefined;
  /** After a relay took one: read the context again, so it shows. */
  sent: () => void;
}

export function feedPosts(o: PostOptions) {
  const { client, owner } = o;
  const target = (key: string) => { const i = o.item(key); return i && o.entry(i.target); };
  /** Build, sign and publish one event of the account's: one line back, whatever fails. */
  const publishOwn = async (build: () => UnsignedEvent, sign: Sign): Promise<Sent> => {
    let signed: NostrEvent;
    try { signed = await sign(build()); } catch (e) { return { ok: false, text: line(e, 'not signed') }; }
    try {
      const results = await lastValueFrom(client.publish(signed).pipe(toArray()));
      const accepted = results.filter((r) => r.status === 'accepted').length;
      if (accepted) o.sent();
      return accepted ? { ok: true, text: `sent · ${accepted} of ${results.length} relays` } : { ok: false, text: `no relay took it · ${results.length} asked` };
    } catch (e) { return { ok: false, text: line(e, 'not sent') }; }
  };
  return {
    async react(key: string, sign: Sign): Promise<Sent> {
      if (!owner) return SIGN_IN;
      const t = target(key);
      return t ? publishOwn(() => reaction(owner, t.event), sign) : GONE;
    },
    /** `position`: seconds into the mix, or undefined for the whole song. On a comment card: a reply in its thread. */
    async comment(key: string, text: string, position: number | undefined, sign: Sign): Promise<Sent> {
      if (!owner) return SIGN_IN;
      const body = text.trim().slice(0, MAX_COMMENT), t = target(key), rootKey = o.item(key)?.comment?.rootKey;
      if (!body) return { ok: false, text: 'write something first' };
      if (!t) return GONE;
      if (rootKey) {
        const root = o.entry(rootKey);
        return root ? publishOwn(() => buildComment(owner, root.event, body, { parent: t.event }), sign) : GONE;
      }
      const at = position === undefined ? undefined : commentPosition(position, (t.data as { duration?: number }).duration);
      return publishOwn(() => buildComment(owner, t.event, body, at === undefined ? {} : { position: at }), sign);
    },
  };
}
