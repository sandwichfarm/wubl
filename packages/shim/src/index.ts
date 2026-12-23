/**
 * The standalone browser shim for a processor host. Keep one authenticated
 * port and include only the three allowed domains. The processor binding and
 * the two domain handlers come from the pinned napplet/web sources.
 */
import type { NappletGlobal } from '@napplet/core';
import { legacyDeviceApi, WUBL_DOMAINS, type FlowApi, type LegacyDeviceApi, type WublDomain } from '@wubl/sdk';
import { connect, postFlow, type DisconnectReason, type Envelope } from './boundary.ts';
import { createFlow } from './generated/flow/binding.ts';
import type { FlowBinding } from './generated/flow/types.ts';
import * as theme from './generated/theme/shim.ts';
import * as resource from './generated/resource/shim.ts';

export { WUBL_DOMAINS, WUBL_NAPS, type WublDomain } from '@wubl/sdk';

export interface WublRuntimeOptions {
  /** A subset of {@link WUBL_DOMAINS} to expose. Default to all three. */
  readonly domains?: readonly string[];
}

export type WublNapplet = Pick<NappletGlobal, 'theme' | 'resource'> & {
  flow: FlowApi;
  /** @deprecated Older device scripts can listen for a local compatibility handle. */
  readonly inc?: LegacyDeviceApi;
};

/** Normalize an allowlist to wubl's domains, in wubl's order. */
export function wublDomains(domains?: readonly string[]): WublDomain[] {
  return WUBL_DOMAINS.filter(domain => !domains || domains.includes(domain));
}

const schedule = globalThis.setTimeout.bind(globalThis);
let binding: FlowBinding | undefined;
let active: readonly WublDomain[] = [];
let realm: Window | undefined;
let enabled = false;

function processor(): FlowBinding {
  if (binding) return binding;
  const current: FlowBinding = createFlow(
    (message, transfer) => current === binding && postFlow(message, transfer),
    drain => schedule(() => { if (current === binding) drain(); }, 0),
  );
  binding = current;
  return current;
}

// Invalidate outstanding work immediately. Guest callbacks must run outside
// the private port event, even when a new install precedes this task.
function disconnected(reason: DisconnectReason): void {
  enabled = false;
  const previous = binding;
  binding = undefined;
  if (previous) schedule(() => previous.dispose(reason), 0);
}

function receive(message: Envelope): void {
  const domain = message.type.split('.', 1)[0];
  if (domain === 'theme' && active.includes('theme')) theme.handleThemeMessage(message);
  if (domain === 'resource' && active.includes('resource')) resource.handleResourceMessage(message);
}

/** Build only the selected namespaces. Older channel listeners use the same flow. */
export function createWublNapplet(domains: readonly WublDomain[]): Partial<WublNapplet> {
  const next: Partial<WublNapplet> = {};
  if (domains.includes('flow')) next.flow = processor().api;
  if (domains.includes('theme')) next.theme = { get: theme.get, onChanged: theme.onChanged };
  if (domains.includes('resource')) {
    next.resource = { info: resource.info, bytes: resource.bytes, bytesMany: resource.bytesMany, bytesAsObjectURL: resource.bytesAsObjectURL };
  }
  const api = next.flow;
  if (!api) return next;
  let legacy: LegacyDeviceApi | undefined;
  return new Proxy(next, {
    get(target, property, receiver) {
      if (property === 'inc') return legacy ??= legacyDeviceApi(api);
      return Reflect.get(target, property, receiver);
    },
    set: (target, key, value) => key !== 'inc' && Reflect.set(target, key, value),
    defineProperty: (target, key, descriptor) => key !== 'inc' && Reflect.defineProperty(target, key, descriptor),
  });
}

/** Install the runtime before any module code and bind once per document. */
export function installWublRuntime(options: WublRuntimeOptions = {}): Partial<WublNapplet> {
  const domains = wublDomains(options.domains);
  if ((realm && window !== realm) || (active.includes('flow') && !domains.includes('flow'))) {
    binding?.dispose();
    binding = undefined;
  }
  realm = window;
  connect(receive, message => { if (enabled) binding!.receive(message); }, disconnected);
  enabled = domains.includes('flow');
  active = domains;
  if (domains.includes('theme')) theme.installThemeShim();
  if (domains.includes('resource')) resource.installResourceShim();
  const napplet = createWublNapplet(domains);
  (globalThis as { napplet?: unknown }).napplet = napplet;
  return napplet;
}
