import { providerRefusal, type SoundSettings } from './policy.ts';
import type { SoundCapabilities, SoundProvider, SoundRequest } from './provider.ts';

interface Delivery {
  settings: SoundSettings;
  provider: SoundProvider;
  caps: SoundCapabilities | null;
  request: SoundRequest;
}

function refusal({ settings, provider, caps, request }: Delivery) {
  return providerRefusal(settings, provider.id, caps, !!request.conditioning);
}

// An estimate can include the same private content as a submission. A draft can
// still show the brief and feasibility locally when no estimate is available.
export async function estimateRequest(delivery: Delivery) {
  const { provider, request } = delivery;
  if (!provider.estimate || refusal(delivery)) return null;
  try {
    return await provider.estimate(request);
  } catch {
    // Unknown cost takes the existing explicit approval path.
    return null;
  }
}

// Approval, retry backoff or restoring the work queue may outlive consent.
export async function sendRequest(delivery: Delivery, signal: AbortSignal, candidate?: string) {
  const denied = refusal(delivery);
  if (denied) return { denied };
  const { provider, request } = delivery;
  const job = candidate !== undefined && provider.refine
    ? await provider.refine({ ...request, parent: { candidate, seed: request.refine?.seed ?? null } }, signal)
    : await provider.submit(request, signal);
  return { job };
}
