/**
 * One person's page (PROFILE), read in the account's Nostr session: their profile, relay list and contacts and their
 * songs go through the catalogue like DISCOVER's; their latest note (kind 1) and article (kind 30023), kinds wubl does
 * not list, are read straight from their write relays and only plain, bounded text crosses over. Never unlisted songs:
 * the catalogue does not keep them.
 */
import { authorInfo, kinds, type NostrClient, type NostrEvent, type ParsedEvent } from '@wubl/nostr';
import { profileOf } from './profile.ts';

export interface PersonProfile { name?: string; picture?: string; about?: string; nip05?: string; website?: string; lud16?: string }
/** `relays`: where it was found, for a link that finds it again. */
export interface NoteView { id: string; text: string; createdAt: number; relays: string[] }
export interface ArticleView { identifier: string; title: string; summary: string; createdAt: number; minutes: number; relays: string[] }
export interface SongView { key: string; title: string; bpm?: string; musicalKey?: string; license?: string; description?: string; createdAt: number }
export interface PersonView {
  pubkey: string;
  profile: PersonProfile;
  writeRelays: string[];
  /** How many people they follow; null before their list is seen. */
  follows: number | null;
  /** Whether the account follows them (as far as its list in the catalogue says); null signed out or on your own page. */
  followed: boolean | null;
  note: NoteView | null;
  article: ArticleView | null;
  songs: SongView[];
  /** Their lists and songs (`lists`), then the note and article (`latest`): relays asked, answered, and whether it ended. */
  lists: { relays: number; answered: number; done: boolean };
  latest: { relays: number; answered: number; done: boolean };
}

const ARTICLE = 30023;
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
const tag = (e: NostrEvent, name: string) => e.tags.find((t) => t[0] === name)?.[1];
const newestOf = (xs: ParsedEvent[]) => xs.sort((a, b) => b.event.created_at - a.event.created_at)[0];
/** Write relays from someone's newest 10002 in the catalogue. */
function writeOf(client: NostrClient, pubkey: string): string[] {
  const r = newestOf(client.catalog.query([{ kinds: [kinds.relays], authors: [pubkey] }]));
  return r ? r.event.tags.filter((t) => t[0] === 'r' && t[1] && (!t[2] || t[2] === 'write')).map((t) => t[1]!) : [];
}

/** The parts of a kind 0 the page shows, each a bounded string; links only if https. */
export function profileFields(content: string): PersonProfile {
  let p: unknown;
  try { p = JSON.parse(content); } catch { return {}; }
  if (!p || typeof p !== 'object') return {};
  const o = p as Record<string, unknown>;
  const website = text(o.website, 200);
  return {
    ...profileOf({ family: 'profile', name: o.name, displayName: o.display_name, picture: o.picture }, 64),
    ...(text(o.about, 600) ? { about: text(o.about, 600) } : {}), ...(text(o.nip05, 120) ? { nip05: text(o.nip05, 120) } : {}),
    ...(website && /^https:\/\/[^\s]+$/i.test(website) ? { website } : {}), ...(text(o.lud16, 120) ? { lud16: text(o.lud16, 120) } : {}),
  };
}

/** A note, not a reply (no `e` tag): replies make no sense out of their thread. */
export function latestNote(events: NostrEvent[], on: Record<string, string[]>): NoteView | null {
  const e = events.find((x) => x.kind === 1 && !x.tags.some((t) => t[0] === 'e'));
  return e ? { id: e.id, text: e.content.slice(0, 1200), createdAt: e.created_at, relays: (on[e.id] ?? []).slice(0, 3) } : null;
}

export function latestArticle(events: NostrEvent[], on: Record<string, string[]>): ArticleView | null {
  const e = events.find((x) => x.kind === ARTICLE && tag(x, 'd') !== undefined);
  if (!e) return null;
  const words = e.content.split(/\s+/).filter(Boolean).length;
  const body = e.content.replace(/[#>*_`[\]()!-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return { identifier: tag(e, 'd') ?? '', title: text(tag(e, 'title'), 160) ?? 'untitled', summary: text(tag(e, 'summary'), 400) ?? body.slice(0, 400),
    createdAt: Number(tag(e, 'published_at')) || e.created_at, minutes: Math.max(1, Math.round(words / 200)), relays: (on[e.id] ?? []).slice(0, 3) };
}

export function songOf(e: ParsedEvent): SongView {
  const d = e.data as { title?: unknown; d?: unknown; license?: unknown; description?: unknown; facets?: unknown };
  const facets = Array.isArray(d.facets) ? d.facets.filter((f): f is string => typeof f === 'string') : [];
  const facet = (name: string) => text(facets.find((f) => f.startsWith(name + ':'))?.slice(name.length + 1), 16);
  return { key: e.key, title: text(d.title, 80) ?? text(d.d, 80) ?? 'untitled', bpm: facet('bpm'), musicalKey: facet('key'),
    license: text(d.license, 64), description: text(d.description, 400), createdAt: e.event.created_at };
}

/**
 * Read one person until `stop`; `refresh` sends the view again (after the account's own list changed). `send` gets the whole view each time something arrives (the caller paces
 * it); `songs` holds their song events by key, so OPEN can find them.
 */
export function readPerson(client: NostrClient, pubkey: string, owner: string | null, send: (v: PersonView) => void, songs: Map<string, ParsedEvent>): { stop: () => void; refresh: () => void } {
  const lists = { relays: 0, answered: 0, done: false }, latest = { relays: 0, answered: 0, done: false };
  let raw: { profile?: PersonProfile; note: NoteView | null; article: ArticleView | null } = { note: null, article: null };
  const asked = new Set<string>(), answered = new Set<string>();
  const newest = (kind: number, author = pubkey) => newestOf(client.catalog.query([{ kinds: [kind], authors: [author] }]));
  const writeRelays = () => writeOf(client, pubkey);
  const view = (): PersonView => {
    const p = newest(kinds.profile), f = newest(kinds.follows), mine = owner ? newest(kinds.follows, owner) : undefined;
    songs.clear();
    for (const s of client.catalog.query([{ kinds: [kinds.song], authors: [pubkey] }])) songs.set(s.key, s);
    return {
      pubkey, profile: { ...(p ? profileOf(p.data, 64) : {}), ...raw.profile }, writeRelays: writeRelays(),
      follows: f ? new Set(f.event.tags.filter((t) => t[0] === 'p').map((t) => t[1])).size : null,
      followed: !owner || owner === pubkey ? null : !!mine?.event.tags.some((t) => t[0] === 'p' && t[1] === pubkey),
      note: raw.note, article: raw.article, songs: [...songs.values()].map(songOf).sort((a, b) => b.createdAt - a.createdAt),
      lists: { ...lists }, latest: { ...latest },
    };
  };
  const stop = new AbortController();
  const readLatest = async () => {
    const relays = [...new Set([...writeRelays().slice(0, 4), ...client.settings.relays])];
    latest.relays = relays.length;
    send(view());
    const r = await client.authored({ pubkey, kinds: [kinds.profile, 1, ARTICLE], relays, limit: 10 }, stop.signal);
    if (stop.signal.aborted) return;
    const p = r.events.find((e) => e.kind === kinds.profile);
    raw = { ...(p ? { profile: profileFields(p.content) } : {}), note: latestNote(r.events, r.on), article: latestArticle(r.events, r.on) };
    Object.assign(latest, { answered: r.answered.length, done: true });
    send(view());
  };
  const filters = [...authorInfo([pubkey]).filters, { kinds: [kinds.follows], authors: [pubkey], limit: 1 }, { kinds: [kinds.song], authors: [pubkey] }];
  // The lists come first: the note and article are read from the relays their 10002 names.
  const sub = client.discover({ filters }, { signal: stop.signal }).subscribe({
    next: (c) => {
      if (c.type === 'relay') {
        asked.add(c.relay);
        if (c.phase === 'results' && c.outcome === 'eose') answered.add(c.relay);
        Object.assign(lists, { relays: asked.size, answered: answered.size });
      }
      send(view());
    },
    error: () => { lists.done = true; void readLatest(); },
    complete: () => { lists.done = true; void readLatest(); },
  });
  send(view());
  return { stop: () => { stop.abort(); sub.unsubscribe(); }, refresh: () => send(view()) };
}

/** The account's newest contact list: read fresh from its relays, or the catalogue's copy if that is newer. */
export async function newestContacts(client: NostrClient, owner: string): Promise<{ event: NostrEvent | null; answered: number; asked: number }> {
  const relays = [...new Set([...writeOf(client, owner), ...client.settings.relays, ...client.settings.lookupRelays])];
  const r = await client.authored({ pubkey: owner, kinds: [kinds.follows], relays });
  const cached = newestOf(client.catalog.query([{ kinds: [kinds.follows], authors: [owner] }]))?.event;
  const read = r.events[0];
  const event = !cached ? read ?? null : !read || cached.created_at > read.created_at ? cached : read;
  return { event, answered: r.answered.length, asked: relays.length };
}
