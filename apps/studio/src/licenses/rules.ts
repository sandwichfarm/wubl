/**
 * What a licence changes in the studio. Two things:
 * - your own restrictive licence (all rights reserved, no derivatives, non-commercial): PUBLISH first asks you to
 *   accept that enforcing it is up to you;
 * - a song opened from someone else (`ProjectMeta.origin`): its licence limits what you may publish of it. No
 *   derivatives or all rights reserved: not at all. Share-alike: only under the same licence. Non-commercial: only
 *   under a non-commercial licence.
 * Every rule comes from the licence's `Terms`; a licence without terms (most of the SPDX list) restricts nothing here.
 */
import type { SongOrigin } from '@wubl/engine';
import { ALL_RIGHTS_RESERVED, licenseOf, type License } from './catalogue.ts';

/** Licences whose holder keeps rights others could break. */
export function restrictive(id: string): boolean {
  const t = licenseOf(id).terms;
  return !!t && (t.derivatives === 'no' || !t.commercial);
}

/** The one line PUBLISH shows before sending under a restrictive licence. */
export function enforcementNote(id: string): { lead: string; text: string } {
  const l = licenseOf(id);
  return {
    lead: l.id === ALL_RIGHTS_RESERVED ? 'Copyright is yours to enforce.' : `${l.short} is yours to enforce.`,
    text: 'wubl publishes the licence with your work. It is not a law firm and takes no part in licence disputes.',
  };
}

export interface OriginRule {
  /** Why this song can't be published at all (no derivatives). */
  readonly blocked?: string;
  /** The only licence it may go out under (share-alike). */
  readonly lockedTo?: string;
  /** Licences it may go out under. */
  allowed(id: string): boolean;
  /** One short line for PROJECT INFO and PUBLISH. */
  readonly note?: string;
}

const FREE_RULE: OriginRule = { allowed: () => true };

/** What the song this one came from allows. `me` is the signed-in pubkey: your own song restricts nothing. */
export function originRule(origin: SongOrigin | undefined, me?: string): OriginRule {
  if (!origin || origin.pubkey === me) return FREE_RULE;
  const l: License = licenseOf(origin.license ?? ALL_RIGHTS_RESERVED);
  const from = origin.title ? `“${origin.title}”` : 'the song this came from';
  const t = l.terms;
  if (!t) return { ...FREE_RULE, note: `${from} is under ${l.short}: read its licence before publishing` };
  if (t.derivatives === 'no') {
    return { blocked: `${from} is ${l.short}: you can play and study it here, but not publish a version of it`, allowed: () => false, note: `${l.short} · no publishing` };
  }
  if (t.derivatives === 'share-alike') return { lockedTo: l.id, allowed: (id) => licenseOf(id).id === l.id, note: `${l.short} · share alike: same licence` };
  if (!t.commercial) return { allowed: (id) => licenseOf(id).terms?.commercial === false, note: `${l.short} · non-commercial licences only` };
  return { ...FREE_RULE, note: `${l.short}${t.attribution ? ' · credit the author' : ''}` };
}
