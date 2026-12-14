import type { ChannelHandle } from '@napplet/core';
import { incOnChannelOpened } from '@napplet/nap/inc/sdk';
import { hideWublNotice, showWublNotice, type NoticeModule } from './notice.ts';

/**
 * Where a module is running.
 * - `wubl`: a wubl shell opened the module's channel.
 * - `nip5d`: a NIP-5D shell (it injected `window.napplet`) that is not wubl.
 * - `standalone`: no shell at all, e.g. the HTML file opened in a browser tab.
 */
export type ShellKind = 'wubl' | 'nip5d' | 'standalone';

export interface ConnectOptions {
  /** Named in the notice shown outside wubl. */
  readonly module: NoticeModule;
  /** Called once per channel a shell opens to this module. */
  onChannel(handle: ChannelHandle): void;
  /**
   * How long a shell that exposes NAP-INC has to open the channel before the
   * module calls it "not wubl" and shows its notice. The notice goes away as
   * soon as a channel opens. Default 4000 ms.
   */
  readonly timeoutMs?: number;
  /** Show the notice outside wubl (default true). */
  readonly notice?: boolean;
}

export interface Connection {
  /** Settles once: `wubl` when a channel opens, otherwise after the timeout. */
  readonly kind: Promise<ShellKind>;
  /** Stop listening and remove any notice. */
  close(): void;
}

/**
 * Wait for a wubl shell. A wubl shell opens a NAP-INC channel to every module
 * it mounts; nothing else does, so the channel is the positive signal. A
 * generic NIP-5D shell either lacks INC (decided at once) or never opens the
 * channel (decided at the timeout). Outside wubl the module shows a branded
 * notice with a link, instead of a blank frame, and does nothing else: other
 * shells keep working exactly as before.
 */
export function connectToWubl(opts: ConnectOptions): Connection {
  const w = globalThis as { napplet?: { inc?: unknown } };
  const showNotice = opts.notice !== false;
  let settle!: (k: ShellKind) => void;
  let settled = false;
  const kind = new Promise<ShellKind>((r) => { settle = (k) => { if (!settled) { settled = true; r(k); } }; });

  if (!w.napplet || !w.napplet.inc) {
    const k: ShellKind = w.napplet ? 'nip5d' : 'standalone';
    if (showNotice) showWublNotice(opts.module, k);
    settle(k);
    return { kind, close: hideWublNotice };
  }

  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    timer = undefined;
    if (showNotice) showWublNotice(opts.module, 'nip5d');
    settle('nip5d');
  }, opts.timeoutMs ?? 4000);

  const sub = incOnChannelOpened((h) => {
    if (timer) { clearTimeout(timer); timer = undefined; }
    hideWublNotice();
    settle('wubl');
    opts.onChannel(h);
  });

  return {
    kind,
    close() {
      if (timer) clearTimeout(timer);
      sub.close();
      hideWublNotice();
    },
  };
}
