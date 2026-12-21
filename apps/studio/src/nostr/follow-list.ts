/**
 * FOLLOW and UNFOLLOW change one `p` tag of the account's newest contact list (kind 3) and keep everything else in it:
 * other tags, relay hints, pet names and its content. A list that could not be read is never replaced by a short one.
 */
import type { NostrEvent, UnsignedEvent } from '@wubl/nostr';

export interface FollowAsk {
  owner: string;
  target: string;
  follow: boolean;
  /** The newest list found, and how many of the relays asked answered. */
  newest: NostrEvent | null;
  answered: number;
  /** Start a new list when none was found: only after the person says so. */
  create?: boolean;
  now: number;
}
export type FollowEdit =
  | { ok: true; event: UnsignedEvent }
  | { ok: false; text: string; unchanged?: true; canCreate?: true };

/** A kind 3 must stay under the relays' event size limit (as @wubl/nostr checks it). */
const MAX_BYTES = 65536;

export function editFollows(a: FollowAsk): FollowEdit {
  if (a.target === a.owner) return { ok: false, text: 'that is you', unchanged: true };
  if (!a.answered) return { ok: false, text: 'none of your relays answered · nothing changed' };
  if (!a.newest && !a.create) return { ok: false, text: 'no follow list found on your relays', canCreate: true };
  if (a.newest && a.newest.pubkey !== a.owner) return { ok: false, text: 'that list is not yours · nothing changed' };
  const tags = a.newest?.tags.map((t) => [...t]) ?? [];
  const has = tags.some((t) => t[0] === 'p' && t[1] === a.target);
  if (has === a.follow) return { ok: false, text: a.follow ? 'already followed' : 'not followed', unchanged: true };
  const next = a.follow ? [...tags, ['p', a.target]] : tags.filter((t) => !(t[0] === 'p' && t[1] === a.target));
  const event: UnsignedEvent = { pubkey: a.owner, kind: 3, created_at: Math.max(a.now, (a.newest?.created_at ?? 0) + 1), tags: next, content: a.newest?.content ?? '' };
  if (new TextEncoder().encode(JSON.stringify(event)).length >= MAX_BYTES) return { ok: false, text: 'your follow list is too large to change here' };
  return { ok: true, event };
}
