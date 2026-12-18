/** The parts of DISCOVER its window needs on the main thread: plain functions, none of `@wubl/nostr`. */
import { decode } from 'nostr-tools/nip19';
import type { KindFilter } from './discover.ts';

const OPENS: readonly KindFilter[] = ['everything', 'modules', 'presets', 'songs', 'samples', 'clips', 'packs'];
/** Why an item kind can't be opened yet, or null when it can (every kind DISCOVER lists opens; see open.ts). */
export function comingSoon(group: KindFilter | null): string | null {
  return group && OPENS.includes(group) ? null : 'opening this kind is coming soon';
}

/** A published preset's params, kept only for params the module declares and clamped to their ranges (untrusted input). */
export function clampParams(raw: unknown, specs: readonly { id: string; min: number; max: number }[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const s of specs) {
    const v = (raw as Record<string, unknown>)[s.id];
    if (typeof v === 'number' && Number.isFinite(v)) out[s.id] = Math.min(s.max, Math.max(s.min, v));
  }
  return out;
}

/** "2h ago", "yesterday", "3d ago", "1w ago", "2mo ago". */
export function ago(seconds: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - seconds);
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 2 * 86400) return 'yesterday';
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  if (s < 30 * 86400) return `${Math.floor(s / (7 * 86400))}w ago`;
  if (s < 365 * 86400) return `${Math.floor(s / (30 * 86400))}mo ago`;
  return `${Math.floor(s / (365 * 86400))}y ago`;
}

/** The `kind:pubkey:d` coordinate a studio module kind (an naddr) stands for, or null for built-ins and local modules. */
export function coordinateOfKind(kind: string): string | null {
  try {
    const n = decode(kind.trim().replace(/^nostr:/, ''));
    return n.type === 'naddr' ? `${n.data.kind}:${n.data.pubkey}:${n.data.identifier}` : null;
  } catch { return null; }
}

/** Nested packs open at most this deep below the selected one. */
export const MAX_PACK_DEPTH = 4;
/** Can `key` open below the trail of packs already open (the selected pack first)? Refuses cycles and depth. */
export function nestPack(trail: readonly string[], key: string): { ok: true } | { ok: false; reason: string } {
  if (trail.includes(key)) return { ok: false, reason: 'already open above: a pack that contains itself' };
  if (trail.length > MAX_PACK_DEPTH) return { ok: false, reason: `packs open at most ${MAX_PACK_DEPTH} deep` };
  return { ok: true };
}
