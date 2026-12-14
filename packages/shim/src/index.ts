/**
 * @wubl/shim: the shell side of a wubl module's runtime.
 *
 * Upstream `@napplet/shim` (napplet/napplet, MIT) installs `window.napplet`
 * inside a napplet frame. Even with a domain allowlist it bundles all 31
 * domain installers. A wubl module only ever gets NAP-INC, NAP-THEME and
 * NAP-RESOURCE, so this wrapper builds the same `window.napplet` from just
 * those three upstream domain shims (`@napplet/nap/<domain>/shim`) and the
 * shared NIP-5D boundary. The objects and wire messages are upstream's, so a
 * module sees exactly what it would under `@napplet/shim` with
 * `domains: ['inc', 'theme', 'resource']`.
 */
import type { NappletGlobal } from '@napplet/core';
import { connectShell, onShellMessage, type ShellMessage } from '@napplet/nap/boundary';
import { channel as incChannel, emit as incEmit, on as incOn, handleIncMessage, installIncShim } from '@napplet/nap/inc/shim';
import * as themeShim from '@napplet/nap/theme/shim';
import * as resourceShim from '@napplet/nap/resource/shim';
import { WUBL_DOMAINS, type WublDomain } from '@wubl/sdk';

export { WUBL_DOMAINS, WUBL_NAPS, type WublDomain } from '@wubl/sdk';

export interface WublRuntimeOptions {
  /** A subset of {@link WUBL_DOMAINS} to expose. Default: all three. Unknown names are dropped. */
  readonly domains?: readonly string[];
}

/** The `window.napplet` a wubl module sees. */
export type WublNapplet = Pick<NappletGlobal, WublDomain>;

type Handler = (msg: { type: string; [key: string]: unknown }) => void;
const ROUTES: Readonly<Record<WublDomain, Handler>> = {
  inc: handleIncMessage as Handler,
  theme: themeShim.handleThemeMessage as Handler,
  resource: resourceShim.handleResourceMessage as Handler,
};
const INSTALL: Readonly<Record<WublDomain, () => void>> = {
  inc: () => { installIncShim(); },
  theme: () => { themeShim.installThemeShim(); },
  resource: () => { resourceShim.installResourceShim(); },
};

/** Normalize an allowlist to wubl's domains, in wubl's order. */
export function wublDomains(domains?: readonly string[]): WublDomain[] {
  if (!domains) return [...WUBL_DOMAINS];
  const want = new Set(domains);
  return WUBL_DOMAINS.filter((d) => want.has(d));
}

/** Build the namespace object for the given domains, without installing anything. */
export function createWublNapplet(domains: readonly WublDomain[]): Partial<WublNapplet> {
  const napplet: Partial<WublNapplet> = {};
  if (domains.includes('inc')) napplet.inc = { emit: incEmit, on: incOn, channel: incChannel };
  if (domains.includes('theme')) napplet.theme = { get: themeShim.get, onChanged: themeShim.onChanged };
  if (domains.includes('resource')) {
    napplet.resource = { info: resourceShim.info, bytes: resourceShim.bytes, bytesMany: resourceShim.bytesMany, bytesAsObjectURL: resourceShim.bytesAsObjectURL };
  }
  return napplet;
}

let installed: Set<WublDomain> | null = null;

/**
 * Install `window.napplet` for a wubl module. Call before the module's own
 * script runs. It opens the NIP-5D channel to the shell (upstream boundary)
 * and routes only `inc.*`, `theme.*` and `resource.*` messages.
 */
export function installWublRuntime(options: WublRuntimeOptions = {}): Partial<WublNapplet> {
  const domains = wublDomains(options.domains);
  connectShell();
  const napplet = createWublNapplet(domains);
  (globalThis as { napplet?: unknown }).napplet = napplet;
  if (!installed) {
    installed = new Set();
    onShellMessage((msg: ShellMessage) => {
      const dot = msg.type.indexOf('.');
      const domain = msg.type.slice(0, dot) as WublDomain;
      if (installed!.has(domain) && (globalThis as { napplet?: Record<string, unknown> }).napplet?.[domain]) {
        ROUTES[domain](msg as { type: string; [key: string]: unknown });
      }
    });
  }
  for (const d of domains) if (!installed.has(d)) { installed.add(d); INSTALL[d](); }
  return napplet;
}
