import { acceptsDevice, type FlowApi, type FlowHandle } from './flow.ts';
import { hideWublNotice, showWublNotice, type NoticeModule } from './notice.ts';

/** A wubl device flow, another NIP-5D shell, or a file opened in a browser tab. */
export type ShellKind = 'wubl' | 'nip5d' | 'standalone';

export interface ConnectOptions {
  /** Named in the notice shown outside wubl. */
  readonly module: NoticeModule;
  /** Called for each wubl flow the host opens to this module. */
  onFlow(handle: FlowHandle): void;
  /** Wait this long for a device flow before showing the notice. Default 4000 ms. */
  readonly timeoutMs?: number;
  /** Show the notice outside wubl (default true). */
  readonly notice?: boolean;
}

export interface Connection {
  /** Settles once, even if a flow opens after the timeout. */
  readonly kind: Promise<ShellKind>;
  /** Stop listening and remove any notice. */
  close(): void;
}

/** Generic shells can offer FLOW for other formats. Accept only wubl's
 * device format, keeping the listener active after a late start. */
export function connectToWubl(opts: ConnectOptions): Connection {
  const { napplet } = globalThis as { napplet?: { flow?: FlowApi } };
  const showNotice = opts.notice !== false;
  if (!napplet?.flow) {
    const kind = napplet ? 'nip5d' : 'standalone';
    if (showNotice) showWublNotice(opts.module, kind);
    return { kind: Promise.resolve(kind), close: hideWublNotice };
  }

  let settle!: (kind: ShellKind) => void;
  const kind = new Promise<ShellKind>((resolve) => { settle = resolve; });
  const timer = setTimeout(() => {
    if (showNotice) showWublNotice(opts.module, 'nip5d');
    settle('nip5d');
  }, opts.timeoutMs ?? 4000);

  const unsubscribe = napplet.flow.onOpened((handle) => {
    if (!acceptsDevice(handle)) { handle.close(); return; }
    clearTimeout(timer);
    hideWublNotice();
    settle('wubl');
    opts.onFlow(handle);
  });

  return {
    kind,
    close() {
      clearTimeout(timer);
      unsubscribe();
      hideWublNotice();
    },
  };
}
