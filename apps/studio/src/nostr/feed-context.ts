/**
 * What people did with the FEED cards in view (worker side): reactions, claimed zap totals and timed comments, live.
 * A song card counts what was said about its song and its mix together.
 */
import { authorInfo, type NostrClient, type ParsedEvent, type summarizeContext } from '@wubl/nostr';
import type { Subscription } from 'rxjs';
import type { Directory } from './discover.ts';

export interface FeedComment { id: string; pubkey: string; author: string; picture?: string; text: string; position?: number; createdAt: number }
export interface ItemContext {
  key: string;
  reactions: number;
  /** Whether the account reacted. */
  reacted: boolean;
  /** Sats in zap receipts as they claim them: a total to show, not proof of payment. */
  sats: number;
  /** In timeline order; comments on the whole song last. */
  comments: FeedComment[];
}
type Summary = ReturnType<typeof summarizeContext>;

const MAX_TEXT = 500;
const empty = (s: Summary) => !s.reactions.length && !s.comments.length && !s.receiptClaims.length;
const MAX_PEOPLE = 200;

/** One card's context from the summaries of the events it is made of. */
export function contextOf(key: string, summaries: readonly Summary[], owner: string | null, dir: Pick<Directory, 'label' | 'picture'>): ItemContext {
  const reactions = new Map<string, ParsedEvent>(), receipts = new Map<string, number>(), comments = new Map<string, FeedComment>();
  for (const s of summaries) {
    for (const r of s.reactions) if (r.event.content !== '-') reactions.set(r.event.id, r);
    for (const r of s.receiptClaims) {
      const msat = r.data.family === 'social' && r.data.type === 'receipt' ? r.data.amountMsat ?? 0 : 0;
      receipts.set(r.event.id, msat);
    }
    for (const c of s.comments) {
      const d = c.data as { position?: number }, pk = c.event.pubkey, picture = dir.picture(pk);
      comments.set(c.event.id, { id: c.event.id, pubkey: pk, author: pk === owner ? 'you' : dir.label(pk), ...(picture ? { picture } : {}),
        text: c.event.content.slice(0, MAX_TEXT), ...(d.position !== undefined ? { position: d.position } : {}), createdAt: c.event.created_at });
    }
  }
  const at = (c: FeedComment) => c.position ?? Infinity;
  return { key, reactions: reactions.size, reacted: !!owner && [...reactions.values()].some((r) => r.event.pubkey === owner),
    sats: Math.floor([...receipts.values()].reduce((a, b) => a + b, 0) / 1000),
    comments: [...comments.values()].sort((a, b) => at(a) - at(b) || a.createdAt - b.createdAt) };
}

/**
 * Follow the context of these cards (`targets`: card key → the events it is made of) until `stop`; `send` is told when
 * something changed. `restart` reads again, after the account published something about one of them.
 */
export function watchContext(client: NostrClient, owner: string | null, targets: ReadonlyMap<string, ParsedEvent[]>, dir: Directory, send: () => void) {
  const summaries = new Map<string, Summary>(), asked = new Set<string>();
  let sub: Subscription | null = null, restarting = false;
  const subs: Subscription[] = [];
  const events = [...new Map([...targets.values()].flat().map((e) => [e.key, e])).values()];
  const askProfiles = (s: Summary) => {
    const want = [...new Set(s.comments.map((c) => c.event.pubkey))].filter((pk) => !asked.has(pk)).slice(0, Math.max(0, MAX_PEOPLE - asked.size));
    if (!want.length) return;
    for (const pk of want) asked.add(pk);
    subs.push(client.discover(authorInfo(want)).subscribe({ next: send, error: () => { /* an unnamed commenter shows as anon */ } }));
  };
  const start = () => {
    sub?.unsubscribe();
    if (!events.length) return;
    restarting = summaries.size > 0;
    sub = client.contexts(events, { live: true }).subscribe({
      // Read again, `contexts` first says nothing is known: keep what was, until the catalogue answers.
      next: (c) => { if (restarting && summaries.has(c.key) && empty(c.summary)) return; summaries.set(c.key, c.summary); askProfiles(c.summary); send(); },
      error: () => { /* the cards keep what they had */ },
    });
    restarting = false;
  };
  start();
  return {
    contexts: (): ItemContext[] => [...targets].map(([key, es]) => contextOf(key, es.flatMap((e) => summaries.get(e.key) ?? []), owner, dir)),
    restart: start,
    stop() { sub?.unsubscribe(); sub = null; for (const s of subs) s.unsubscribe(); subs.length = 0; },
  };
}
