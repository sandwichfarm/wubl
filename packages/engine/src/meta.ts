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
}

export const META_LIMITS = { authors: 12, author: 60, tags: 24, tag: 32, about: 2000 } as const;
/** The fields a musician (or an agent) writes; `created` is set once by the studio. */
export const META_FIELDS = ['authors', 'tags', 'about'] as const;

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

/** Tidy untrusted meta; undefined when nothing is left. */
export function normalizeMeta(v: unknown): ProjectMeta | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const authors = list(o.authors, META_LIMITS.authors, (s) => oneLine(s).slice(0, META_LIMITS.author));
  const tags = list(o.tags, META_LIMITS.tags, cleanTag);
  const about = typeof o.about === 'string' && o.about.trim() ? o.about.trim().slice(0, META_LIMITS.about) : undefined;
  const created = typeof o.created === 'number' && Number.isFinite(o.created) && o.created > 0 ? Math.round(o.created) : undefined;
  const m: ProjectMeta = { ...(authors ? { authors } : {}), ...(tags ? { tags } : {}), ...(about ? { about } : {}), ...(created ? { created } : {}) };
  return Object.keys(m).length ? m : undefined;
}
