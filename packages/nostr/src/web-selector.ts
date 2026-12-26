// Song recovery runs at startup. Keep this selector independent of the client,
// signature verifier and relay stack, even on a completely offline launch.
export const webKinds = Object.freeze([5129, 15129, 35129]);
export type WebProtocol = 'napplet' | 'flow';

/** Match case and tag arity, retaining untagged historical declarations. */
export function webProtocol(event: { tags: readonly (readonly unknown[])[] }): WebProtocol | undefined {
  const selectors = event.tags.filter(t => t[0] === 'T');
  if (!selectors.length) return 'napplet';
  const first = selectors[0]!;
  if (selectors.length === 1 && first.length === 2 && (first[1] === 'flow' || first[1] === 'napplet')) return first[1];
}

/** Only for deciding whether a refused unpinned archive can retain a stopped slot. Never authorizes execution. */
export function hasLegacyWebSelector({ kind, tags }: Record<string, unknown>): boolean {
  return typeof kind === 'number' && webKinds.includes(kind)
    && Array.isArray(tags) && tags.every(Array.isArray) && webProtocol({ tags }) === 'napplet';
}
