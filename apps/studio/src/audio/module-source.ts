import { findModule, type DevicePin, type DeviceRef, type Project } from '@wubl/engine';
import { isNappletAddress, type DeviceHost, type DeviceMountOptions } from '@wubl/host';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import { BUNDLED_WASM } from '../generated/wasm-devices.ts';
import { builtinPin } from '../builtin-projection.ts';
import { parseLocalKind, samePin, type ModulePayload } from '../module-kind.ts';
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
  const { title, html, hash } = device;
  if (pin?.projection !== 'wasm') return { address, title, hash, html, protocol: 'flow', projection: 'iframe' };
  const compiled = BUNDLED_WASM[address];
  if (!compiled) throw new Error('compiled module is unavailable');
  return { address, title, hash: compiled.hash, wasm: compiled.wasm.slice(), protocol: 'flow', projection: 'wasm' };
}

/** Keep signed transport data out of the editor. Only the exact processor bytes may be mounted. */
async function externalSource(address: string, resolve: Resolve, pin?: DevicePin | null): Promise<ModuleSource> {
  if (isNappletAddress(address)) {
    const d = await (pin ? resolve(address, pin) : resolve(address));
    const { title, hash, dTag, eventId, fromCopy } = d;
    const base = { address, title, hash, dTag, eventId, ...(fromCopy ? { fromCopy } : {}) };
    return d.projection === 'wasm'
      ? { ...base, wasm: d.wasm.slice(), protocol: 'flow', projection: 'wasm' }
      : { ...base, html: d.html, protocol: d.protocol, projection: 'iframe' };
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

/** Quarantine and playback admit the same source through the same independent built-in pin. */
export async function mountProcessor(host: DeviceHost, id: string, src: ModuleSource, rate: number, admission: Pick<DeviceMountOptions, 'timeoutMs' | 'signal'>) {
  const { address, protocol = 'napplet', projection, hash, title, dTag } = src;
  const { signal, timeoutMs } = admission;
  const builtin = BUNDLED_DEVICES.find(d => d.id === address);
  const pin = builtin && protocol === 'flow' ? builtinPin(address, projection) : undefined;
  // Only the original Torus on a live track predates Studio-mediated motion requests.
  const legacy = address === 'torus' && src.protocol === 'napplet' && timeoutMs === undefined
    ? await historicalDevice(address) : undefined;
  const legacyInteractivePin = legacy?.interactive && legacy.hash === hash && legacy.html === src.html ? legacy.hash : undefined;
  const options: DeviceMountOptions = {
    title, hash, dTag, protocol, rate, signal, applicationPin: pin?.hash, legacyInteractivePin,
    interactive: protocol === 'flow' ? builtin?.interactive : !!legacyInteractivePin,
    ...(timeoutMs === undefined ? {} : { timeoutMs, callerTimed: true }),
  };
  return host.mount(id, projection === 'wasm' ? src.wasm : src.html, options);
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
      if (current?.kind !== ref.kind || !samePin(current.pin, ref.pin)) controller.abort();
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
      if (!controller.signal.aborted && now.ref.kind === ref.kind && samePin(now.ref.pin, ref.pin)) return;
      ref = now.ref;
    }
  }
}
