/**
 * The NAP domains a wubl module may use, and the revision of each that wubl
 * implements (read from the napplet NAP track, napplet/naps@005a70f, 2026-12-13).
 *
 * - inc: the device protocol rides one NAP-INC channel the shell opens.
 * - theme: modules may follow the studio's colours.
 * - resource: reserved for remote-loaded samples (not used by the studio yet).
 *
 * Everything else napplets can do (relays, signing, storage, outbox …) is
 * deliberately absent: a wubl module is nostr-agnostic and has no network.
 */
export const WUBL_DOMAINS = ['inc', 'theme', 'resource'] as const;
export type WublDomain = (typeof WUBL_DOMAINS)[number];

export const WUBL_NAPS: Readonly<Record<WublDomain, { readonly nap: string; readonly source: string; readonly stage: 'merged' | 'draft' }>> = {
  inc: { nap: 'NAP-INC', source: 'napplet/naps@005a70f', stage: 'merged' },
  theme: { nap: 'NAP-THEME', source: 'napplet/naps@005a70f', stage: 'merged' },
  resource: { nap: 'NAP-RESOURCE', source: 'napplet/naps#80@ae5b9c6', stage: 'draft' },
};
