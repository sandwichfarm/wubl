import { findModule, type DevicePin, type DeviceRef, type Project } from '@wubl/engine';
import { isNappletAddress, workerEligible as reviewedWorker, type DeviceHost, type DeviceMountOptions } from '@wubl/host';
import { archiveFrameOptions, archivePermit, bindArchive, readArchivedBuiltin } from '@wubl/host/archive';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import { BUNDLED_WASM } from '../generated/wasm-devices.ts';
import { builtinPin } from '../builtin-projection.ts';
import { parseLocalKind, samePin, sameSource, type ModulePayload } from '../module-kind.ts';
import { loadLocalModule } from '../modules.ts';
import type { AddressDevice } from './signed-devices.ts';

export type ModuleSource = ModulePayload & {
  readonly address: string;
  readonly title: string;
  readonly hash: string;
  readonly dTag?: string;
  readonly eventId?: string;
  readonly fromCopy?: boolean;
};

// The editor may inspect or copy bytes. Only the exact source returned by
// verification can be probed or played as the historical publication.
const publications = new WeakMap<ModuleSource, object>();

type Resolve = (address: string, pin?: DevicePin) => Promise<AddressDevice>;

export function pinOf(src: ModuleSource): DevicePin {
  const { protocol = 'napplet', projection = 'iframe', hash, eventId } = src;
  return { protocol, projection, hash, ...(eventId ? { eventId } : {}) };
}

async function historicalDevice(address: string) {
  const { LEGACY_DEVICES } = await import('../generated/legacy-devices.ts');
  return LEGACY_DEVICES.find(d => d.id === address);
}

async function bundledSource(address: string, pin?: DevicePin | null): Promise<ModuleSource | undefined> {
  const device = BUNDLED_DEVICES.find(d => d.id === address);
  if (!device) return;
  if (pin === null || pin?.protocol === 'napplet') {
    const old = await historicalDevice(address);
    if (!old) throw new Error('original module is unavailable');
    return { address, title: old.title, hash: old.hash, html: old.html, protocol: 'napplet', projection: 'iframe' };
  }
  if (pin && !samePin(pin, builtinPin(address, pin.projection))) return readArchivedBuiltin(address, pin);
  const { title, html, hash } = device;
  if (pin?.projection !== 'wasm') return { address, title, hash, html, protocol: 'flow', projection: 'iframe' };
  const compiled = BUNDLED_WASM[address];
  if (!compiled) throw new Error('compiled module is unavailable');
  // The generated getter decodes a fresh private allocation for every open.
  return { address, title, hash: compiled.hash, wasm: compiled.wasm, protocol: 'flow', projection: 'wasm' };
}

/** Keep signed transport data out of the editor. Only the exact processor bytes may be mounted. */
async function externalSource(address: string, resolve: Resolve, pin?: DevicePin | null): Promise<ModuleSource> {
  if (isNappletAddress(address)) {
    const d = await (pin ? resolve(address, pin) : resolve(address));
    const { title, hash, dTag, eventId, fromCopy } = d;
    const base = { address, title, hash, dTag, eventId, ...(fromCopy ? { fromCopy } : {}) };
    // Signed resolution shares its cache with later users. Never give a caller that backing.
    const source: ModuleSource = d.projection === 'wasm'
      ? { ...base, wasm: d.wasm.slice(), protocol: 'flow', projection: 'wasm' }
      : { ...base, html: d.html, protocol: d.protocol, projection: 'iframe' };
    if (d.legacyProof) publications.set(source, d.legacyProof);
    return source;
  }
  const kind = parseLocalKind(address);
  if (!kind) throw new Error(`unknown device ${address}`);
  const local = await loadLocalModule(address);
  if (!local) throw new Error('module bytes are not on this machine');
  const base = { address, title: local.title, hash: kind.hash };
  return local.projection === 'wasm'
    ? { ...base, wasm: local.wasm, protocol: 'flow', projection: 'wasm' }
    : { ...base, html: local.html, protocol: kind.protocol, projection: 'iframe' };
}

/** A null pin means a historical project. An omitted pin means a new library or editor selection. */
export async function processorSource(kind: string, resolve: Resolve, pin?: DevicePin | null): Promise<ModuleSource> {
  const source = await bundledSource(kind, pin) ?? await externalSource(kind, resolve, pin);
  if (pin === null && source.protocol !== 'napplet') throw new Error('the project has no pin for this binding');
  if (pin && !samePin(pin, pinOf(source))) throw new Error('saved module pin differs from the available implementation');
  return source;
}

/** Only the current reviewed document may opt into its separate processor worker. */
export function workerEligible({ kind, pin }: Pick<DeviceRef, 'kind' | 'pin'>): boolean {
  return !!pin && samePin(pin, builtinPin(kind, 'iframe')) && reviewedWorker(pin.hash);
}

function currentGrant(src: ModuleSource) {
  if (src.protocol !== 'flow') return;
  const builtin = BUNDLED_DEVICES.find(d => d.id === src.address);
  if (!builtin) return;
  const pin = builtinPin(src.address, src.projection);
  if (!pin || src.hash !== pin.hash || src.eventId !== undefined || src.dTag !== undefined || src.fromCopy)
    throw new Error('device pin mismatch');
  return { hash: pin.hash, interactive: builtin.interactive };
}

type Admission = Pick<DeviceMountOptions, 'timeoutMs' | 'signal' | 'placement'>;
type MountSource = ModuleSource & { legacyProof?: object };

function mountIdentity(src: MountSource, archived: ReturnType<typeof archivePermit>,
  callerTimed: boolean, legacyInteractivePin?: string) {
  if (archived?.projection === 'iframe') return archiveFrameOptions(src, callerTimed);
  const grant = archived ?? currentGrant(src);
  if (src.protocol === 'flow') return { applicationPin: grant?.hash, interactive: grant?.interactive };
  return {
    legacyInteractivePin,
    interactive: !!legacyInteractivePin,
    ...(src.eventId && { eventId: src.eventId, legacyProof: publications.get(src) ?? src.legacyProof }),
  };
}

/** Quarantine and playback admit the same source through the same independent built-in pin. */
export async function mountProcessor(host: DeviceHost, id: string, src: MountSource, rate: number, admission: Admission) {
  const { address, protocol = 'napplet', projection, hash, title, dTag } = src;
  const { signal, timeoutMs, placement } = admission;
  const archived = archivePermit(src);
  if (placement === 'worker' && (archived || !workerEligible({ kind: address, pin: pinOf(src) })))
    throw new Error('ineligible processor placement');
  // Only the exact bundled Napplet Torus can receive legacy interaction on a live track.
  const legacy = address === 'torus' && src.protocol === 'napplet' && timeoutMs === undefined
    ? await historicalDevice(address) : undefined;
  const legacyInteractivePin = legacy?.interactive && legacy.hash === hash && legacy.html === src.html ? legacy.hash : undefined;
  const options: DeviceMountOptions = {
    title, hash, dTag, protocol, rate, signal,
    ...mountIdentity(src, archived, timeoutMs !== undefined, legacyInteractivePin),
    placement: projection === 'wasm' ? undefined : placement,
    ...(timeoutMs === undefined ? {} : { timeoutMs, callerTimed: true }),
  };
  const mounting = host.mount(id, projection === 'wasm' ? src.wasm : src.html, options);
  if (!archived) return mounting;
  const handle = await mounting;
  bindArchive(src, handle);
  return handle;
}

/** Verification can outlive several edits to the same slot. Cancel stale admissions and launch only the final choice. */
export class ProcessorAdmissions {
  private readonly pending = new Map<string, { ref: DeviceRef; controller: AbortController }>();

  constructor(
    private readonly project: () => Project,
    private readonly mount: (ref: DeviceRef, signal: AbortSignal) => Promise<void>,
  ) {}

  cancelSuperseded(wanted: ReadonlyMap<string, { ref: DeviceRef }>): void {
    for (const [id, { ref, controller }] of this.pending) {
      const current = wanted.get(id)?.ref;
      if (!current || !sameSource(current, ref)) controller.abort();
    }
  }

  async launch(ref: DeviceRef): Promise<void> {
    for (;;) {
      const controller = new AbortController();
      this.pending.set(ref.id, { ref, controller });
      try { await this.mount(ref, controller.signal); }
      finally { this.pending.delete(ref.id); }
      const project = this.project();
      const now = findModule(project, ref.id);
      if (!now || project.tracks[now.chain]?.frozen) return;
      if (!controller.signal.aborted && sameSource(now.ref, ref)) return;
      ref = now.ref;
    }
  }
}
