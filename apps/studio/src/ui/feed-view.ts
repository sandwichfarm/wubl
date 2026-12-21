/** How FEED words and colours its cards: pure, so the cards stay small. */
import type { FeedItem } from '../nostr/feed-items.ts';
import { ago } from '../nostr/discover-ui.ts';

const VERB: Record<FeedItem['type'], string> = {
  songs: 'published a song', mixes: 'published a mix', releases: 'released', stems: 'shared stems', modules: 'published a module',
  presets: 'shared a preset', samples: 'shared a sample', clips: 'shared a clip', packs: 'shared a pack', comments: 'commented',
};
/** "published a song · 2h" */
export const headline = (i: Pick<FeedItem, 'type' | 'createdAt'>) => `${VERB[i.type]} · ${when(i.createdAt)}`;
/** The small type tag at the right of a card's header. */
export const tagOf = (t: FeedItem['type']) => t === 'mixes' ? 'MIX' : t.replace(/s$/, '').toUpperCase();
export const when = (createdAt: number) => ago(createdAt).replace(/ ago$/, '');

const GLYPH: Partial<Record<FeedItem['type'], { g: string; c: string }>> = {
  modules: { g: 'MO', c: '#1FD18A' }, presets: { g: 'PR', c: '#F4F4F4' }, samples: { g: 'SA', c: '#FFD21F' }, clips: { g: 'CL', c: '#B57BFF' },
  packs: { g: 'PK', c: '#3D7BFF' }, stems: { g: 'ST', c: '#42D4EC' }, releases: { g: 'RE', c: '#FF6B1A' }, mixes: { g: 'MX', c: '#FF6B1A' },
};
/** A compact row's glyph: two letters on its type's colour (an instrument module is blue, as in DISCOVER). */
export function glyphOf(i: Pick<FeedItem, 'type' | 'meta'>): { g: string; c: string } {
  const g = GLYPH[i.type] ?? { g: '?', c: '#9A9AA6' };
  return i.type === 'modules' && /instrument/.test(i.meta[0] ?? '') ? { ...g, c: '#3D7BFF' } : g;
}

/** 2100 → "2.1K", 21000 → "21K". */
export function short(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  return `${k < 10 ? Number(k.toFixed(1)) : Math.round(k)}K`;
}

const TRACK = ['#FF6B1A', '#548BFF', '#1FD18A', '#B57BFF', '#FFD21F', '#42D4EC', '#FF52AC', '#EDEDF0'];
/** A commenter's colour: the same person, the same track colour, everywhere. */
export const colourOf = (pubkey: string) => TRACK[parseInt(pubkey.slice(0, 2), 16) % TRACK.length] ?? TRACK[0]!;

interface Said { id: string; position?: number; createdAt: number }
/** A card's comments in timeline order: timed ones by their place in the song, then whole-song ones, oldest first. */
export function timeline<T extends Said>(comments: readonly T[]): T[] {
  return [...comments].sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.createdAt - b.createdAt);
}
/** The comment the playhead is at: the last timed one at or before `now` seconds. */
export function currentOf(comments: readonly Said[], now: number | undefined): string | null {
  if (now === undefined) return null;
  return timeline(comments).filter((c) => c.position !== undefined && c.position <= now).at(-1)?.id ?? null;
}
