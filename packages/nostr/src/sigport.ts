import { createSigport, type Sigport, type SigportOptions } from '@sigport/core';
import { extension } from '@sigport/core/adapters/extension';
import { remote } from '@sigport/core/adapters/remote';
import { passkey } from '@sigport/core/adapters/passkey';
import { Signing, type Review } from './signing.ts';
import type { Settings } from './settings.ts';

/** Explicitly start detection or pairing on the returned session. Session persistence is opt-in. */
export function signIn(options: Partial<SigportOptions> = {}): Sigport {
  return createSigport({
    ...options,
    namespace: options.namespace ?? 'wubl:nostr:sigport', app: { name: 'wubl', ...options.app },
    storage: options.storage ?? null,
    adapters: options.adapters ?? [extension(), remote(), passkey()],
  });
}

export function sessionSigning(session: Sigport, settings: Settings, review: Review) {
  return new Signing(settings, () => session.getState().active, review);
}
