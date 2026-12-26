import type { DeviceHandle } from './device-handle.ts';
import type { ArtifactPin } from './protocol-selection.ts';
import type { releases } from './history-releases.ts';

export type ArchivePin = Omit<ArtifactPin, 'eventId'> & { readonly eventId?: string };
type Permit = Pick<(typeof releases)[number], 'address' | 'projection' | 'hash' | 'interactive'>;

// Keep privileges with the verified source and then with its specific live handle.
// Neither a project pin nor a copy of an earlier document carries this authority.
const verified = new WeakMap<object, Permit>();

export async function readArchivedBuiltin(address: string, pin: ArchivePin) {
  const { protocol, projection, hash, eventId } = pin;
  const { openRelease } = await import('./history-store.ts');
  const { source, permit } = await openRelease(address, { protocol, projection, hash, eventId });
  verified.set(source, permit);
  return source;
}

export function archivePermit(source: object): Permit | undefined {
  return verified.get(source);
}

/** Recheck the host's actual binding before granting built-in capabilities to the session. */
export function bindArchive(source: object, handle: DeviceHandle): void {
  const permit = verified.get(source);
  if (permit && handle.protocol === 'flow' && handle.projection === permit.projection && handle.hash === permit.hash
    && handle.dTag === undefined && handle.processingWorkerHash === undefined)
    verified.set(handle, permit);
}
