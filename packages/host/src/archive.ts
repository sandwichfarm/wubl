import type { DeviceHandle } from './device-handle.ts';
import type { DeviceMountOptions } from './device-registration.ts';
import type { ArtifactPin } from './protocol-selection.ts';
import type { releases } from './history-releases.ts';

export type ArchivePin = Omit<ArtifactPin, 'eventId'> & { readonly eventId?: string };
type Permit = Pick<(typeof releases)[number],
  'address' | 'title' | 'projection' | 'hash' | 'interactive' | 'native' | 'mediatedControls'>;

// Keep privileges with the verified source and then with its specific live handle.
// Neither a project pin nor a copy of an earlier document carries this authority.
const verified = new WeakMap<object, Permit>();
const admitted = new WeakMap<object, Permit>();

export async function readArchivedBuiltin(address: string, pin: ArchivePin) {
  const { protocol, projection, hash, eventId } = pin;
  const { openRelease } = await import('./history-store.ts');
  const { source, permit } = await openRelease(address, { protocol, projection, hash, eventId });
  verified.set(source, permit);
  return source;
}

export function archivePermit(source: object): Permit | undefined {
  return verified.get(source) ?? admitted.get(source);
}

// Only the original source may select an archived frame profile. A live
// handle can identify its own presentation but cannot authorize a remount.
function framePermit(source?: object) {
  const grant = source && verified.get(source);
  if (!grant || grant.projection !== 'iframe') throw new Error('archive frame required');
  return grant;
}

function interactiveFrame(grant: Permit, callerTimed?: boolean) {
  // The trial build predates mediated controls and was interactive only on a live track.
  return grant.interactive && (!callerTimed || grant.mediatedControls);
}

export function archiveFrameOptions(source: object, callerTimed: boolean) {
  const grant = framePermit(source);
  return { archiveSource: source, applicationPin: grant.hash, interactive: interactiveFrame(grant, callerTimed) };
}

export function nativeArchiveFrame(hash: string, options: DeviceMountOptions): boolean {
  const grant = framePermit(options.archiveSource);
  if (grant.hash !== hash || options.hash !== hash || options.applicationPin !== hash
    || options.protocol !== 'flow' || grant.title !== options.title
    || interactiveFrame(grant, options.callerTimed) !== options.interactive
    || options.dTag !== undefined || options.eventId !== undefined
    || options.legacyProof !== undefined || options.legacyInteractivePin !== undefined) {
    throw new Error('archive binding mismatch');
  }
  if (options.placement === 'worker') throw new Error('ineligible processor placement');
  return grant.native;
}

/** Recheck the host's actual binding before granting built-in capabilities to the session. */
export function bindArchive(source: object, handle: DeviceHandle): void {
  const permit = verified.get(source);
  if (permit && handle.protocol === 'flow' && handle.projection === permit.projection && handle.hash === permit.hash
    && handle.dTag === undefined && handle.processingWorkerHash === undefined)
    admitted.set(handle, permit);
}
