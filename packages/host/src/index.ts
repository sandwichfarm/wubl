/**
 * @wubl/host: the only place wubl touches kehto (docs/01-architecture.md D-A).
 * Swapping to kernl later replaces this package and nothing above it.
 *
 * Devices run as sandboxed NIP-5D napplets (srcdoc, sandbox="allow-scripts",
 * kehto's zero-network CSP). The shell talks to each over one NAP-INC channel
 * (napplet/naps@377bf93) that it opens from its own endpoint.
 *
 * kehto has no host endpoint yet (kehto/web#546), so the shell's endpoint is a
 * loopback NIP-5D session: an inert about:blank window registered like a
 * napplet, bound with a synthetic `napplet.hello` carrying a MessagePort, which
 * is what kehto's injected prelude does inside a real frame. Every message still
 * takes kehto's real routing. kehto caps channels per window at 32, so the
 * host shards devices over several sink sessions.
 *
 * kehto's runtime stays on the main thread (`runtimePlacement: 'main'`). Its
 * worker placement measured better past ~72 modules (docs/kehto-placement.md),
 * but there the host can't read a device's INC endpoint id from
 * `bridge.runtime`; that waits on `bridge.getIncEndpointId` (kehto/web#572).
 */
import { createShellBridge, originRegistry, prepareNappletSrcdoc, resolveShellEnvironment } from '@kehto/shell';

export { resolveDevice, verifyDevice, assertEventMatches, isNappletAddress, DEFAULT_RELAYS, type ResolvedDevice, type DeviceCopy } from './resolve.ts';

const CHANNELS_PER_SINK = 30;

export interface DeviceHandle {
  readonly instanceId: string;
  readonly frame: HTMLIFrameElement;
  /** sha256 of the mounted artifact (hex). */
  readonly hash: string;
  send(payload: unknown): void;
  onMessage(cb: (payload: unknown) => void): void;
  onClosed(cb: (reason: string) => void): void;
  close(): void;
}

interface Sink {
  readonly port: MessagePort;
  readonly windowId: string;
  channels: number;
}

interface Pending {
  readonly resolve: (channelId: string) => void;
  readonly reject: (err: Error) => void;
}

interface Route {
  readonly sink: Sink;
  readonly windowId: string;
  message?: (p: unknown) => void;
  closed?: (r: string) => void;
  buffer: unknown[];
}

/** A no-op kehto adapter: devices get no relays, no signer, no network. Only INC matters. */
function nullAdapter(onRevoked: (info: unknown) => void) {
  return {
    relayPool: { getRelayPool: () => null, trackSubscription() {}, untrackSubscription() {}, openScopedRelay() {}, closeScopedRelay() {}, publishToScopedRelay: () => false, selectRelayTier: () => [] },
    relayConfig: { addRelay() {}, removeRelay() {}, getRelayConfig: () => ({ discovery: [], super: [], outbox: [] }), getNip66Suggestions: () => [] },
    windowManager: { createWindow: () => null },
    auth: { getUserPubkey: () => null, getSigner: () => null },
    config: { getNappUpdateBehavior: () => 'banner' },
    hotkey: { executeHotkeyFromForward() {} },
    hotkeys: { executeHotkeyFromForward() {} },
    workerRelay: { getWorkerRelay: () => null },
    crypto: { verifyEvent: async () => false },
    dm: { sendDm: async () => ({ success: false, error: 'not available in wubl' }) },
    onNappletRevoked: onRevoked,
    filterNappletMessage: () => 'dispatch',
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class DeviceHost {
  private readonly container: HTMLElement;
  private readonly adapter: ReturnType<typeof nullAdapter>;
  private readonly bridge: ReturnType<typeof createShellBridge>;
  private readonly sinks: Sink[] = [];
  private readonly routes = new Map<string, Route>(); // channelId → route
  private readonly pending = new Map<string, Pending>(); // open request id → promise
  private seq = 0;

  /** `container` holds the device frames; the studio positions them (surfaces) with CSS, never by moving them in the DOM. */
  constructor(container: HTMLElement) {
    this.container = container;
    this.adapter = nullAdapter((info) => console.warn('[wubl] device revoked', info));
    this.bridge = createShellBridge(this.adapter as never);
    window.addEventListener('message', this.bridge.handleMessage);
  }

  private newSink(): Sink {
    const inert = document.createElement('iframe');
    inert.style.display = 'none';
    inert.title = 'wubl shell endpoint';
    document.body.append(inert);
    const windowId = `wubl-sink-${this.sinks.length}`;
    const identity = { dTag: windowId, aggregateHash: 'f'.repeat(63) + String(this.sinks.length % 10) };
    originRegistry.register(inert.contentWindow as Window, windowId, identity as never);
    originRegistry.setEnvironment(inert.contentWindow as Window, resolveShellEnvironment(this.adapter as never, identity as never));
    const mc = new MessageChannel();
    this.bridge.handleMessage(new MessageEvent('message', { data: { type: 'napplet.hello' }, source: inert.contentWindow, origin: 'null', ports: [mc.port2] }));
    const sink: Sink = { port: mc.port1, windowId, channels: 0 };
    mc.port1.onmessage = (e) => this.onSink(sink, e.data);
    this.sinks.push(sink);
    return sink;
  }

  private reserveSink(): Sink {
    const sink = this.sinks.find((s) => s.channels < CHANNELS_PER_SINK) ?? this.newSink();
    // Concurrent mounts can all post before the first acknowledgement arrives.
    // Count pending opens against the same limit as established channels.
    sink.channels++;
    return sink;
  }

  private onSink(_sink: Sink, m: Record<string, unknown>): void {
    switch (m.type) {
      case 'inc.channel.open.result': {
        const p = this.pending.get(String(m.id));
        if (!p) return;
        this.pending.delete(String(m.id));
        if (m.error || typeof m.channelId !== 'string') p.reject(new Error(String(m.error ?? 'channel open failed')));
        else p.resolve(m.channelId);
        return;
      }
      case 'inc.channel.event': {
        const r = this.routes.get(String(m.channelId));
        if (!r) return;
        if (r.message) r.message(m.payload);
        else r.buffer.push(m.payload);
        return;
      }
      case 'inc.channel.closed': {
        const id = String(m.channelId);
        const r = this.routes.get(id);
        if (!r) return;
        this.routes.delete(id);
        r.sink.channels--;
        r.closed?.(String(m.reason ?? 'closed'));
      }
    }
  }

  /**
   * Mount device bytes as a sandboxed napplet and open the shell's channel to it.
   * Resolves once the channel is open; the device then sends `hello` on it.
   */
  async mount(instanceId: string, html: string, opts: { title: string; hash?: string; timeoutMs?: number; interactive?: boolean }): Promise<DeviceHandle> {
    const hash = opts.hash ?? (await sha256Hex(html));
    const frame = document.createElement('iframe');
    frame.title = opts.title;
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.sandbox.value = 'allow-scripts';
    frame.dataset.instance = instanceId;
    // Opt-in from the bundled registry only, never from untrusted device HTML.
    if (opts.interactive) {
      frame.dataset.interactive = 'true';
      frame.allow = 'fullscreen *; accelerometer *; gyroscope *';
    }
    this.container.append(frame);
    // Unique per mount: undo can bring an instance back while its old frame is still being torn down,
    // and that teardown must not close the new frame's channel.
    const windowId = `dev-${instanceId}-${++this.seq}`;
    const identity = { dTag: `wubl-${instanceId}`, aggregateHash: hash };
    originRegistry.register(frame.contentWindow as Window, windowId, identity as never);
    const env = resolveShellEnvironment(this.adapter as never, identity as never);
    originRegistry.setEnvironment(frame.contentWindow as Window, env);
    this.bridge.observeFrame(frame, windowId);
    frame.srcdoc = prepareNappletSrcdoc(html, { domains: [...env.capabilities.domains] });

    const deadline = performance.now() + (opts.timeoutMs ?? 8000);
    while (!this.bridge.runtime.getIncEndpointId(windowId)) {
      if (performance.now() > deadline) { frame.remove(); throw new Error(`${opts.title}: device did not start`); }
      await new Promise((r) => setTimeout(r, 15));
    }
    const sink = this.reserveSink();
    const reqId = `open-${++this.seq}`;
    let channelId: string;
    try {
      channelId = await new Promise<string>((resolve, reject) => {
        this.pending.set(reqId, { resolve, reject });
        sink.port.postMessage({ type: 'inc.channel.open', id: reqId, target: this.bridge.runtime.getIncEndpointId(windowId) });
      });
    } catch (error) {
      this.pending.delete(reqId);
      sink.channels--;
      frame.remove();
      throw error;
    }
    const route: Route = { sink, windowId, buffer: [] };
    this.routes.set(channelId, route);

    return {
      instanceId,
      frame,
      hash,
      send: (payload) => sink.port.postMessage({ type: 'inc.channel.emit', channelId, payload }),
      onMessage: (cb) => {
        route.message = cb;
        const buffered = route.buffer.splice(0);
        for (const p of buffered) cb(p);
      },
      onClosed: (cb) => { route.closed = cb; },
      close: () => {
        // A peer close may already have released this channel.
        if (this.routes.delete(channelId)) {
          sink.channels--;
          sink.port.postMessage({ type: 'inc.channel.close', channelId });
        }
        frame.remove();
      },
    };
  }
}
