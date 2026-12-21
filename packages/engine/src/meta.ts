/**
 * What the musician says about a song: who made it, its tags, a few words about it, and when it was first made.
 * Saved in the song (`Project.meta`), so it travels inside .wubl files. The title is `Project.name`, not a field
 * here. Everything that can be read off the song itself (bpm, length, tracks…) is not stored: the studio works
 * it out from the song (`songFacts` in the studio).
 */
export interface ProjectMeta {
  readonly authors?: readonly string[];
  readonly tags?: readonly string[];
  readonly about?: string;
  /** When the song was first made, ms since 1970. */
  readonly created?: number;
  /**
   * The licence of the song and the parts made in it: an SPDX id (`CC-BY-4.0`), `LicenseRef-…` for one SPDX has no
   * id for (all rights reserved), or an https URL. Absent: the studio's default licence applies.
   */
  readonly license?: string;
  /** Whose published song this one was opened from (DISCOVER): its address, author and licence. Set by the studio. */
  readonly origin?: SongOrigin;
}

export interface SongOrigin {
  /** `kind:pubkey:d` of the published song. */
  readonly address: string;
  readonly pubkey: string;
  /** The licence its event carried; absent when it carried none. */
  readonly license?: string;
  readonly title?: string;
}

export const META_LIMITS = { authors: 12, author: 60, tags: 24, tag: 32, about: 2000 } as const;
/** The fields a musician (or an agent) writes; `created` is set once by the studio. */
export const META_FIELDS = ['authors', 'tags', 'about', 'license'] as const;

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** A tag as stored: lower case, one line, no leading '#'. */
export const cleanTag = (s: string): string => oneLine(s).replace(/^#+/, '').toLowerCase().slice(0, META_LIMITS.tag);

function list(v: unknown, max: number, clean: (s: string) => string): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const c = clean(x);
    if (c && !out.some((y) => y.toLowerCase() === c.toLowerCase())) out.push(c);
    if (out.length >= max) break;
  }
  return out.length ? out : undefined;
}

const LICENSE = /^[A-Za-z0-9][A-Za-z0-9.+-]{0,79}$/;
/** A licence as stored: an SPDX-style id or an https URL; undefined when it is neither. */
export function cleanLicense(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (LICENSE.test(s)) return s;
  return /^https:\/\/[^\s]{4,200}$/.test(s) ? s : undefined;
}

function cleanOrigin(v: unknown): SongOrigin | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.address !== 'string' || !/^\d+:[0-9a-f]{64}:[a-z0-9-]{1,64}$/.test(o.address)) return undefined;
  if (typeof o.pubkey !== 'string' || !/^[0-9a-f]{64}$/.test(o.pubkey)) return undefined;
  const license = cleanLicense(o.license);
  const title = typeof o.title === 'string' && o.title.trim() ? oneLine(o.title).slice(0, 80) : undefined;
  return { address: o.address, pubkey: o.pubkey, ...(license ? { license } : {}), ...(title ? { title } : {}) };
}

/** Tidy untrusted meta; undefined when nothing is left. */
export function normalizeMeta(v: unknown): ProjectMeta | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const authors = list(o.authors, META_LIMITS.authors, (s) => oneLine(s).slice(0, META_LIMITS.author));
  const tags = list(o.tags, META_LIMITS.tags, cleanTag);
  const about = typeof o.about === 'string' && o.about.trim() ? o.about.trim().slice(0, META_LIMITS.about) : undefined;
  const created = typeof o.created === 'number' && Number.isFinite(o.created) && o.created > 0 ? Math.round(o.created) : undefined;
  const license = cleanLicense(o.license);
  const origin = cleanOrigin(o.origin);
  const m: ProjectMeta = { ...(authors ? { authors } : {}), ...(tags ? { tags } : {}), ...(about ? { about } : {}), ...(created ? { created } : {}),
    ...(license ? { license } : {}), ...(origin ? { origin } : {}) };
  return Object.keys(m).length ? m : undefined;
}
