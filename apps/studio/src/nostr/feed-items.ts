/**
 * FEED's list, framework-free and pure: which kinds it reads, and how signed events become the cards it shows. A song
 * and its mix (same author, same `d`) are one SONG card that plays the mix; a single whose tracks are all on screen is
 * not shown again; a comment names what it is about. Everything here crosses the worker port, so a card is small and
 * plain: strings and numbers, no events.
 */
import { browse, kinds, type ParsedEvent, type Query } from '@wubl/nostr';
import { describe, groupOf, listedManifests, type KindFilter } from './discover.ts';
import { songOf } from './person-read.ts';

export type FeedType = 'songs' | 'mixes' | 'releases' | 'stems' | 'modules' | 'presets' | 'samples' | 'clips' | 'packs' | 'comments';

export const FEED_TYPES: readonly { id: FeedType; label: string; kinds: readonly number[] }[] = [
  { id: 'songs', label: 'SONGS', kinds: [kinds.song] },
  { id: 'mixes', label: 'MIXES', kinds: [kinds.track] },
  { id: 'releases', label: 'RELEASES', kinds: [kinds.album] },
  { id: 'stems', label: 'STEMS', kinds: [kinds.stems] },
  { id: 'modules', label: 'MODULES', kinds: [kinds.module, kinds.manifest] },
  { id: 'presets', label: 'PRESETS', kinds: [kinds.preset] },
  { id: 'samples', label: 'SAMPLES', kinds: [kinds.sample] },
  { id: 'clips', label: 'CLIPS', kinds: [kinds.clip] },
  { id: 'packs', label: 'PACKS', kinds: [kinds.pack] },
  { id: 'comments', label: 'COMMENTS', kinds: [kinds.comment] },
];
/** What wubl publishes: the kinds a FEED comment has to be about. */
const WUBL_KINDS = FEED_TYPES.filter((t) => t.id !== 'comments').flatMap((t) => [...t.kinds]);

export const typeOf = (kind: number): FeedType | null => FEED_TYPES.find((t) => t.kinds.includes(kind))?.id ?? null;

/**
 * Every kind at once (the type toggles filter what was read, so switching one back on needs no new read), and
 * comments on any of them. `author`: one person's activity, their items and the comments they left.
 */
export function feedQuery(author?: string): Query {
  const authors = author ? [author] : undefined;
  const items = browse({ kinds: WUBL_KINDS, ...(authors ? { authors } : {}) });
  return { filters: [...items.filters, { kinds: [kinds.comment], '#K': WUBL_KINDS.map(String), limit: 100, ...(authors ? { authors } : {}) }] };
}

/** What plays or previews for a card: the mix of a song card, else the event itself. Fields as preview-window's `Target`. */
export interface FeedPlay { key: string; revision: string; kind: number; group?: KindFilter; subtype?: string }
/** What a comment is about. */
export interface FeedRoot { key: string; kind: number; title: string; pubkey: string; author: string; play: FeedPlay }
export interface FeedItem {
  /** The card: a song card goes by the song's key. */
  key: string;
  revision: string;
  type: FeedType;
  kind: number;
  /** DISCOVER's group and subtype, so its LOAD / ADD / PLAY actions apply. */
  group?: KindFilter;
  subtype?: string;
  pubkey: string;
  author: string;
  picture?: string;
  createdAt: number;
  title: string;
  /** Short facts: "84 BPM", "F MIN", "CC BY 4.0", "3 TRACKS", or DISCOVER's subtitle ("effect · tape wobble"). */
  meta: string[];
  /** An https cover. */
  image?: string;
  /** Seconds, for a mix. */
  duration?: number;
  play: FeedPlay;
  /** The key reactions, comments and zaps go to: a song card's mix, because a comment's position indexes its audio. */
  target: string;
  /** The song's coordinate when one is known (a song card, or a mix or stems linked to their song): OPEN PROJECT. */
  song?: string;
  /** Whether the author has a lightning address, so ⚡ can ask for an invoice. */
  lightning: boolean;
  comment?: { text: string; position?: number; rootKey: string; root: FeedRoot | null };
}

/** Names and pictures from the directory; `lookup` finds an event FEED did not list (a comment's root). */
export interface FeedPeople {
  owner: string | null;
  label(pubkey: string): string;
  picture(pubkey: string): string | undefined;
  lightning(pubkey: string): boolean;
  lookup(key: string): ParsedEvent | undefined;
}

const MAX_TEXT = 500;
const https = (url: unknown) => typeof url === 'string' && /^https:\/\//i.test(url) ? url : undefined;
const songKeyOf = (e: ParsedEvent) => `${kinds.song}:${e.event.pubkey}:${(e.data as { d?: string }).d ?? ''}`;
const linkedSong = (e: ParsedEvent) => ((e.data as { links?: { target: string }[] }).links ?? [])
  .find((l) => l.target.startsWith(`${kinds.song}:${e.event.pubkey}:`))?.target;

export function playOf(e: ParsedEvent): FeedPlay {
  const group = groupOf(e.event.kind) ?? undefined, subtype = describe(e).subtype;
  return { key: e.key, revision: e.event.id, kind: e.event.kind, ...(group ? { group } : {}), ...(subtype ? { subtype } : {}) };
}

/** `fm` is "F MIN", `c#` is "C# MAJ"; anything else as written. */
const keyLabel = (k: string) => { const m = /^([a-g])([#b]?)(m?)$/i.exec(k); return m ? `${m[1]!.toUpperCase()}${m[2]} ${m[3] ? 'MIN' : 'MAJ'}` : k.toUpperCase(); };

function songMeta(...es: (ParsedEvent | undefined)[]): string[] {
  const vs = es.filter((e): e is ParsedEvent => !!e).map(songOf);
  const first = <K extends 'bpm' | 'musicalKey' | 'license'>(k: K) => vs.find((v) => v[k])?.[k];
  const bpm = first('bpm'), key = first('musicalKey'), license = first('license');
  return [bpm && `${bpm} BPM`, key && keyLabel(key), license?.toUpperCase()].filter((x): x is string => !!x);
}

function base(e: ParsedEvent, type: FeedType, p: FeedPeople): FeedItem {
  const { title, subtitle, subtype } = describe(e), group = groupOf(e.event.kind) ?? undefined;
  const data = e.data as { image?: { url?: string }; duration?: number };
  const image = https(data.image?.url);
  return { key: e.key, revision: e.event.id, type, kind: e.event.kind, ...(group ? { group } : {}), ...(subtype ? { subtype } : {}),
    pubkey: e.event.pubkey, author: e.event.pubkey === p.owner ? 'you' : p.label(e.event.pubkey), ...(p.picture(e.event.pubkey) ? { picture: p.picture(e.event.pubkey) } : {}),
    createdAt: e.event.created_at, title, meta: subtitle ? [subtitle.slice(0, 80)] : [], ...(image ? { image } : {}),
    ...(typeof data.duration === 'number' ? { duration: data.duration } : {}), play: playOf(e), target: e.key, lightning: p.lightning(e.event.pubkey) };
}

/** A song card that plays its mix: the song's title and key, the mix's audio, cover and length. */
function songCard(song: ParsedEvent, mix: ParsedEvent | undefined, p: FeedPeople): FeedItem {
  const card = base(song, 'songs', p);
  if (!mix) return { ...card, meta: songMeta(song), song: song.key };
  const m = base(mix, 'mixes', p);
  return { ...card, meta: songMeta(song, mix), createdAt: Math.max(card.createdAt, m.createdAt), play: m.play, target: mix.key, song: song.key,
    ...(m.image ?? card.image ? { image: m.image ?? card.image } : {}), ...(m.duration !== undefined ? { duration: m.duration } : {}) };
}

function commentCard(e: ParsedEvent, p: FeedPeople): FeedItem {
  const d = e.data as { root: { key: string }; position?: number };
  const r = p.lookup(d.root.key);
  const root: FeedRoot | null = r ? { key: r.key, kind: r.event.kind, title: describe(r).title, pubkey: r.event.pubkey,
    author: r.event.pubkey === p.owner ? 'you' : p.label(r.event.pubkey), play: playOf(r) } : null;
  return { ...base(e, 'comments', p), title: root?.title ?? 'untitled', meta: [],
    comment: { text: e.event.content.slice(0, MAX_TEXT), ...(d.position !== undefined ? { position: d.position } : {}), rootKey: d.root.key, root },
    ...(root?.play ? { play: root.play } : {}) };
}

function itemCard(e: ParsedEvent, type: FeedType, p: FeedPeople): FeedItem {
  const card = base(e, type, p);
  if (type === 'mixes') { const song = linkedSong(e); return { ...card, meta: songMeta(e), ...(song ? { song } : {}) }; }
  if (type === 'stems') { const song = linkedSong(e); return song ? { ...card, song } : card; }
  if (type === 'releases') {
    const tracks = (e.data as { tracks?: string[] }).tracks ?? [];
    return { ...card, meta: [`${tracks.length} TRACK${tracks.length === 1 ? '' : 'S'}`] };
  }
  return card;
}

const covered = (e: ParsedEvent, shown: ReadonlyMap<string, ParsedEvent>) => {
  const tracks = (e.data as { tracks?: string[] }).tracks ?? [];
  return tracks.length > 0 && tracks.every((t) => shown.has(t));
};

/** The roots of comments neither listed nor in the catalogue yet: fetch these (bounded) so the comments can name them. */
export function missingRoots(entries: readonly ParsedEvent[], lookup: FeedPeople['lookup']): string[] {
  const roots = entries.flatMap((e) => e.event.kind === kinds.comment ? [(e.data as { root: { key: string } }).root.key] : []);
  return [...new Set(roots)].filter((k) => !lookup(k));
}

/** Shape what was read into cards, newest first. Covered singles and listed manifests are hidden before any type filter. */
export function feedItems(entries: readonly ParsedEvent[], p: FeedPeople): FeedItem[] {
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const hidden = listedManifests(entries);
  const mixes = new Map(entries.filter((e) => e.event.kind === kinds.track).map((e) => [songKeyOf(e), e]));
  const out: FeedItem[] = [];
  for (const e of entries) {
    const type = typeOf(e.event.kind);
    if (!type || hidden.has(e.key)) continue;
    if (type === 'songs') out.push(songCard(e, mixes.get(e.key), p));
    else if (type === 'mixes' && byKey.has(songKeyOf(e))) continue;
    else if (type === 'releases' && covered(e, byKey)) continue;
    else if (type === 'comments') out.push(commentCard(e, p));
    else out.push(itemCard(e, type, p));
  }
  return out.sort((a, b) => b.createdAt - a.createdAt || (a.key < b.key ? -1 : 1));
}

/** The cards of the types switched on. */
export const ofTypes = (items: readonly FeedItem[], on: readonly FeedType[]) => items.filter((i) => on.includes(i.type));

/** A comment's `position` tag: seconds to 0.1, inside the audio, a plain decimal (never exponent notation). */
export function commentPosition(seconds: number, duration?: number): number | undefined {
  if (!Number.isFinite(seconds)) return undefined;
  const end = duration !== undefined && Number.isFinite(duration) && duration > 0 ? duration : 86_400;
  return Math.min(Math.round(Math.max(seconds, 0) * 10) / 10, Math.floor(end * 10) / 10);
}
