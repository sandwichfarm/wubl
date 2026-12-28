import type { FrameBinding } from '@sandwichfarm/flow/types';
import type { DeviceMountOptions, PresentationEvents } from './device-registration.ts';
import { legacyDocumentHash } from './legacy-publication.ts';
import { mountLegacyFrame } from './legacy-supervision.ts';

interface Launch {
  source: string;
  hash: string;
  container: HTMLElement;
  options: DeviceMountOptions;
  events: PresentationEvents;
}

/** The saved selector identifies the source. Its only audio endpoint is FLOW. */
export async function prepareLegacy(request: Launch): Promise<FrameBinding> {
  const { source, hash, container, options, events } = request;
  const digest = await legacyDocumentHash(source, hash, options);
  events.signal.throwIfAborted();
  const interactive = options.legacyInteractivePin !== undefined && !options.callerTimed;
  return mountLegacyFrame({
    html: source, hash: digest, container, interactive,
    title: options.title, timeoutMs: options.timeoutMs, signal: events.signal, onRevoked: events.revoked,
  });
}
