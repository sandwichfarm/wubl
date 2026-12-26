import type { Event as NostrEvent } from 'nostr-tools';
import type { Verified } from './artifact-verdict.ts';

export interface ArtifactPin {
  readonly protocol: 'napplet' | 'flow';
  readonly projection: 'iframe' | 'wasm';
  readonly hash: string;
  readonly eventId: string;
}

/** The verifier authenticates these tags before issuing a read request. */
export function flowProjection(event: NostrEvent): 'iframe' | 'wasm' | undefined {
  if (event.kind === 1063) return 'wasm';
  return event.tags.some(t => t[0] === 'T' && t[1] === 'flow') ? 'iframe' : undefined;
}

export function checkPin(event: NostrEvent, pin?: ArtifactPin): void {
  if (!pin) return;
  const projection = flowProjection(event);
  const digest = event.tags.find(t => t[0] === 'x')?.[1];
  if (pin.eventId !== event.id || pin.hash !== digest || pin.projection !== (projection ?? 'iframe')
    || pin.protocol !== (projection ? 'flow' : 'napplet')) {
    throw new Error('module publication differs from its saved pin');
  }
}

/** Protect against stale or mismatched native replies, including an old pre-selector helper. */
export function checkVerdict(event: NostrEvent, result: Verified): void {
  const projection = flowProjection(event);
  const identifier = event.kind === 35129 ? event.tags.find(t => t[0] === 'd')?.[1] : '';
  const selector = event.tags.filter(t => t[0] === 'T');
  const first = selector[0];
  const valid = !first || (projection !== 'wasm' && selector.length === 1 && first.length === 2 && first[1] === result.protocol);
  if (!valid || result.dTag !== identifier || result.eventId !== event.id || result.projection !== (projection ?? 'iframe')
    || result.protocol !== (projection ? 'flow' : 'napplet') || !event.tags.some(t => t[0] === 'x' && t[1] === result.hash)) {
    throw new Error('publication verifier returned a different artifact');
  }
}
