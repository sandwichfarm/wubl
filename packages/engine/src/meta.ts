import { clean_license, clean_tag, normalize_meta } from './generated/arrangement.js';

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

/** A tag as stored: lower case, one line, no leading '#'. */
export const cleanTag = (s: string): string => clean_tag(s);

/** A licence as stored: an SPDX-style id or an https URL; undefined when it is neither. */
export function cleanLicense(v: unknown): string | undefined {
  return clean_license(v);
}

/** Tidy untrusted meta; undefined when nothing is left. */
export function normalizeMeta(v: unknown): ProjectMeta | undefined {
  return normalize_meta(v);
}
