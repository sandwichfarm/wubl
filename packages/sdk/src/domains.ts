/**
 * The NAP domains a wubl module may use, and the revision of each that wubl
 * implements. The Web binding for FLOW uses binary payloads from napplet/naps#166.
 *
 * - flow: the device protocol uses the clocked flow opened by the shell.
 * - theme: modules may follow the studio's colours.
 * - resource: reserved for remote-loaded samples (not used by the studio yet).
 *
 * Everything else napplets can do (relays, signing, storage, outbox …) is
 * deliberately absent: a wubl module is nostr-agnostic and has no network.
 */
export const WUBL_DOMAINS = ['flow', 'theme', 'resource'] as const;
export type WublDomain = (typeof WUBL_DOMAINS)[number];

export const WUBL_NAPS: Readonly<Record<WublDomain, { readonly nap: string; readonly source: string; readonly stage: 'merged' | 'draft' }>> = {
  flow: { nap: 'NAP-FLOW', source: 'napplet/naps#170', stage: 'draft' },
  theme: { nap: 'NAP-THEME', source: 'napplet/naps@005a70f', stage: 'merged' },
  resource: { nap: 'NAP-RESOURCE', source: 'napplet/naps#80@ae5b9c6', stage: 'draft' },
};
