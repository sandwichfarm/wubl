import type { DevicePin, Project } from '@wubl/engine';
import { DeviceUnavailableError, resolveDevice, verifyDevice, type ArtifactPin, type ResolvedDevice } from '@wubl/host';
import { hasLegacyWebSelector } from '@wubl/nostr/web-selector';
import { addressRelays } from '../nostr/address-relays.ts';
import { loadAddressCopy, saveAddressCopy, type AddressCopy } from '../modules.ts';
import { addressRefs, MAX_MODULE_BYTES, type SignedCopies } from '../song-file.ts';

export type AddressDevice = ResolvedDevice & { readonly fromCopy?: boolean };

export function normalizeAddress(address: string): string {
  return address.trim().replace(/^nostr:/, '');
}

export function eventPin(pin?: DevicePin): ArtifactPin | undefined {
  if (!pin) return;
  if (!pin.eventId) throw new Error('signed module is missing its event ID');
  const { eventId, protocol, projection, hash } = pin;
  return { eventId, protocol, projection, hash };
}

/** Check the signed identity and pin before a song import can update a kept copy. */
export async function keepSignedCopies(project: Project, copies: ReadonlyMap<string, AddressCopy>): Promise<SignedCopies> {
  const refs = new Map(addressRefs(project).map(r => [r.key, r]));
  const checked: { address: string; copy: AddressCopy; protocol: DevicePin['protocol']; pinned: boolean }[] = [];
  const selections = new Map<string, DevicePin | string>();
  for (const [key, copy] of copies) {
    const ref = refs.get(key);
    const address = ref?.address ?? key;
    const pin = eventPin(ref?.pin);
    const verified = await verifyDevice(address, copy, pin).catch(async error => {
      // Preserve an unrelated copy already on disk. A referenced failure must never fall back to it.
      if (!ref && await loadAddressCopy(address)) return null;
      if (!ref || pin || !hasLegacyWebSelector(copy.event)) throw error;
      // Confirm against the same archive before recording a refusal across project saves.
      // A transient verifier failure alone must not disable an otherwise valid instrument.
      return verifyDevice(address, copy).catch(reason => {
        selections.set(address, (reason instanceof Error ? reason.message : String(reason)).slice(0, 512));
        return null;
      });
    });
    if (!verified) continue;
    if (!pin && verified.protocol !== 'napplet') throw new Error('signed FLOW module needs a pin');
    const snapshot = copyOf(verified);
    if (!snapshot) throw new Error('signed module is too large to keep');
    const { hash, eventId, protocol, projection } = verified;
    if (ref && !pin) selections.set(address, { hash, eventId, protocol, projection });
    checked.push({ address, copy: snapshot, protocol, pinned: !!pin });
  }
  // Prefer an unpinned attachment for an empty historical fallback key. Each
  // imported project plays by event ID, independently of this mutable alias.
  checked.sort((a, b) => Number(a.pinned) - Number(b.pinned));
  for (const { address, copy, protocol } of checked) await saveAddressCopy(address, copy, protocol, 'song');
  return selections;
}

function cacheKey(address: string, pin?: DevicePin): string {
  return pin ? [address, pin.eventId, pin.protocol, pin.projection, pin.hash].join('#') : address;
}

function copyOf(device: ResolvedDevice): AddressCopy | null {
  const size = [...device.blobs.values()].reduce((n, b) => n + b.byteLength, 0);
  if (size > MAX_MODULE_BYTES) return null;
  return structuredClone({ title: device.title, event: { ...device.event }, blobs: device.blobs });
}

async function fetchDevice(address: string, pin?: ArtifactPin): Promise<AddressDevice> {
  // Reopening an exact saved version never needs to query its mutable address.
  if (pin) {
    const saved = await loadAddressCopy(address, pin.eventId);
    if (saved) {
      const device = await verifyDevice(address, saved, pin);
      return saved.fromSong ? { ...device, fromCopy: true } : device;
    }
  }
  try {
    const resolved = await resolveDevice(address, { relays: addressRelays(), pin });
    const copy = copyOf(resolved);
    if (copy) await saveAddressCopy(address, copy, resolved.protocol);
    return resolved;
  } catch (e) {
    if (!(e instanceof DeviceUnavailableError) || pin) throw e;
    const copy = await loadAddressCopy(address);
    if (!copy) throw e;
    try {
      return { ...(await verifyDevice(address, copy)), fromCopy: true };
    } catch (why) {
      throw new Error(`${e.message}. The copy saved with the song was refused. ${why instanceof Error ? why.message : String(why)}`);
    }
  }
}

/** Reuse verified bytes, never a live session. Each pinned event has a separate cache entry. */
export class SignedDevices {
  private readonly resolved = new Map<string, Promise<AddressDevice>>();

  resolve(address: string, pin?: DevicePin): Promise<AddressDevice> {
    const a = normalizeAddress(address);
    const key = cacheKey(a, pin);
    let task = this.resolved.get(key);
    if (!task) {
      task = fetchDevice(a, eventPin(pin));
      this.resolved.set(key, task);
      task.catch(() => this.resolved.delete(key));
    }
    return task;
  }

  async copy(address: string, pin?: DevicePin): Promise<AddressCopy | null> {
    const a = normalizeAddress(address);
    const protocol = pin?.protocol ?? 'napplet';
    const session = this.resolved.get(cacheKey(a, pin));
    const device = await session?.catch(() => null);
    if (device?.protocol === protocol) return copyOf(device);
    const kept = await loadAddressCopy(a, pin?.eventId);
    if (!kept) return null;
    const verified = await verifyDevice(a, kept, eventPin(pin)).catch(() => null);
    return verified?.protocol === protocol ? copyOf(verified) : null;
  }
}
