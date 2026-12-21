/** The account's Nostr session's PROFILE calls (social.ts spreads them in): one person's page, and FOLLOW. */
import { lastValueFrom, toArray } from 'rxjs';
import type { NostrClient, NostrEvent, ParsedEvent, UnsignedEvent } from '@wubl/nostr';
import { newestContacts, readPerson, type PersonView } from './person-read.ts';
import { editFollows } from './follow-list.ts';
import { paced, until } from './paced.ts';

export type FollowResult = { ok: boolean; text: string; canCreate?: true };

export function personCalls(client: NostrClient, owner: string | null, pace: number) {
  /** The songs on the open page, by key, so OPEN finds them. */
  const songs = new Map<string, ParsedEvent>();
  let stopPerson = () => {}, refreshPerson = () => {};
  const stop = () => { stopPerson(); stopPerson = () => {}; };
  const calls = {
    /** Follow one person's page (PROFILE) until the next call or `closePerson`. DISCOVER keeps reading beside it. */
    person(pubkey: string, onView: (v: PersonView) => unknown): Promise<void> {
      stopPerson();
      const { ended, end } = until();
      let last: PersonView | null = null;
      const send = paced(pace, () => last && onView(last));
      const r = readPerson(client, pubkey, owner, (v) => { last = v; send(); }, songs);
      refreshPerson = r.refresh;
      stopPerson = () => { r.stop(); send.stop(); songs.clear(); refreshPerson = () => {}; end(); };
      return ended;
    },
    closePerson: stop,

    /** FOLLOW or UNFOLLOW: the newest contact list, read fresh, with one `p` tag changed; `sign` is the account's. */
    async setFollow(target: string, follow: boolean, create: boolean, sign: (e: UnsignedEvent) => Promise<NostrEvent>): Promise<FollowResult> {
      if (!owner) return { ok: false, text: 'sign in to follow' };
      const { event: newest, answered } = await newestContacts(client, owner);
      const edit = editFollows({ owner, target, follow, newest, answered, create, now: Math.floor(Date.now() / 1000) });
      if (!edit.ok) return { ok: !!edit.unchanged, text: edit.text, ...(edit.canCreate ? { canCreate: true as const } : {}) };
      const results = await lastValueFrom(client.publish(await sign(edit.event)).pipe(toArray()));
      const accepted = results.filter((r) => r.status === 'accepted').length;
      refreshPerson();
      return accepted ? { ok: true, text: `${follow ? 'following' : 'unfollowed'} · ${accepted} of ${results.length} relays` } : { ok: false, text: `no relay took it · ${results.length} asked` };
    },
  };
  return { calls, songs, stop };
}
