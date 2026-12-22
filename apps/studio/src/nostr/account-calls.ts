/** The account's Nostr session's own lists (social.ts spreads the call in): profile, relays, servers and contacts. */
import { authorInfo, kinds, type NostrClient, type ParsedEvent } from '@wubl/nostr';
import { profileOf, type Profile } from './profile.ts';
import { paced, until } from './paced.ts';

interface AccountLists { profile?: Profile; writeRelays?: string[]; servers?: string[]; follows?: number; settled: boolean; answered: string[] }

export function accountCalls(client: NostrClient, owner: string | null, pace: number) {
  let stopLists = () => {};
  const stop = () => { stopLists(); stopLists = () => {}; };
  const calls = {
    /** The account's own profile, relay list, servers and contacts: what is known now, then every change. */
    async lists(onLists: (l: AccountLists) => unknown): Promise<void> {
      stop();
      if (!owner) return;
      const { ended, end } = until();
      const known: AccountLists = { settled: false, answered: [] };
      const send = paced(pace, () => {
        const newest = (kind: number) => client.catalog.query([{ kinds: [kind], authors: [owner] }]).sort((a, b) => b.event.created_at - a.event.created_at)[0];
        const tagged = (e: ParsedEvent, name: string) => e.event.tags.filter((t) => t[0] === name && t[1]);
        const p = newest(kinds.profile), r = newest(kinds.relays), s = newest(kinds.servers), f = newest(kinds.follows);
        return onLists({ ...known, ...(p ? { profile: profileOf(p.data, 64) } : {}),
          ...(r ? { writeRelays: tagged(r, 'r').filter((t) => !t[2] || t[2] === 'write').map((t) => t[1]!) } : {}),
          ...(s ? { servers: tagged(s, 'server').map((t) => t[1]!) } : {}), ...(f ? { follows: new Set(tagged(f, 'p').map((t) => t[1])).size } : {}) });
      });
      // The lists lookup is finite (no live tail): it asks the bootstrap relays and, once the 10002 is in, the account's
      // write relays, then completes. Which relays answered, and that it ended, tell "no list" apart from "not yet".
      const settle = () => { known.settled = true; send(); };
      const subs = [
        client.discover(authorInfo([owner])).subscribe({ next: (c) => {
          if (c.type === 'relay' && c.phase === 'results' && c.outcome === 'eose' && !known.answered.includes(c.relay)) known.answered = [...known.answered, c.relay];
          send();
        }, error: settle, complete: settle }),
        client.discover({ filters: [{ kinds: [kinds.follows], authors: [owner], limit: 1 }] }).subscribe({ next: send, error: () => {} }),
      ];
      stopLists = () => { send.stop(); for (const x of subs) x.unsubscribe(); end(); };
      await ended;
    },
  };
  return { calls, stop };
}
