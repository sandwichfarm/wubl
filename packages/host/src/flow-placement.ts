import { REVIEWED_DISPATCH, REVIEWED_EFFECT } from './generated/device-policies.ts';
import { REVIEWED_COMPILED } from './generated/compiled-policies.ts';
import type { DeviceMountOptions } from './device-registration.ts';

export function compiledTempo(hash: string, applicationPin?: string): boolean {
  return applicationPin === hash && Object.values(REVIEWED_COMPILED).includes(hash);
}

/** Qualify a registered build, never a request from a document or its manifest. */
export function workerEligible(hash: string): boolean {
  const { applicationPin, digest, documentPin } = REVIEWED_EFFECT;
  return hash === documentPin && REVIEWED_DISPATCH[hash] === 'guarded'
    && applicationPin === digest && /^[a-f0-9]{64}$/.test(digest);
}

/** A restricted document gets the current host-owned interpreter. A reviewed
 * older document keeps its original packed profile and deferred dispatch. */
export function framePolicy(hash: string, options: DeviceMountOptions) {
  const { applicationPin, placement } = options;
  const dispatch = applicationPin === hash && Object.hasOwn(REVIEWED_DISPATCH, hash)
    ? REVIEWED_DISPATCH[hash] : undefined;
  if (placement === 'worker') {
    if (!dispatch || !workerEligible(hash) || options.interactive) throw new Error('ineligible processor placement');
    return { processor: REVIEWED_EFFECT, native: true };
  }
  return { dispatch, native: !applicationPin || !!dispatch };
}
