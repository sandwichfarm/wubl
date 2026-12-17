/**
 * Kind 0 as the studio shows it, from the profile `@wubl/nostr` already parsed: a bounded display name and an https
 * picture. Untrusted text: trimmed and cut, never rendered as markup. Pictures load with no referrer and fall back to
 * initials when they fail.
 */
export interface Profile { name?: string; picture?: string }

const str = (v: unknown, max: number) => typeof v === 'string' && v.trim() && v.length <= 512 ? v.trim().slice(0, max) : undefined;

/** `data` is a ParsedEvent's `data` (family 'profile'); anything else gives {}. */
export function profileOf(data: unknown, max = 32): Profile {
  const d = data as { family?: string; name?: unknown; displayName?: unknown; picture?: unknown } | undefined;
  if (d?.family !== 'profile') return {};
  const name = str(d.displayName, max) ?? str(d.name, max);
  const picture = typeof d.picture === 'string' && /^https:\/\//i.test(d.picture) ? d.picture : undefined;
  return { ...(name ? { name } : {}), ...(picture ? { picture } : {}) };
}

/** Two letters for an avatar without a picture. */
export const initialsOf = (label: string) =>
  (label.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2) || label.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2) || '?').toUpperCase();
