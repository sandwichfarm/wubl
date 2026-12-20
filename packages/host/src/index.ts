/**
 * @wubl/host: the only place wubl touches kehto (docs/01-architecture.md D-A).
 * Swapping to kernl later replaces this package and nothing above it.
 *
 * The shell opens one NAP-INC channel (napplet/naps@005a70f) to each device.
 * HTML devices run in sandboxed frames. The experimental build also mounts
 * pinned WASM artifacts in workers. Both use Kehto's normal channel routing.
 * Kehto caps channels per endpoint at 32, so the host shards devices over
 * several INC-only host peers.
 *
 * kehto's runtime stays on the main thread (`runtimePlacement: 'main'`). Its
 * worker placement measured better past ~72 modules (docs/kehto-placement.md),
 * but there the host can't read a device's INC endpoint id from
 * `bridge.runtime`; that waits on `bridge.getIncEndpointId` (kehto/web#572).
 */
import { createShellBridge, originRegistry, prepareNappletSrcdoc, resolveShellEnvironment } from '@kehto/shell';

export { resolveDevice, verifyDevice, assertEventMatches, isNappletAddress, DEFAULT_RELAYS, type ResolvedDevice, type DeviceCopy } from './resolve.ts';

const CHANNELS_PER_SINK = 30;

/** Only the build's bundled registry supplies WASM artifacts and their independent hash pins. */
interface WasmArtifact {
  readonly base64: string;
  readonly manifest: unknown;
}

export type DeviceSource = { readonly title: string; readonly hash: string } &
  ({ readonly html: string } | { readonly wasm: WasmArtifact });

interface MountOptions {
  readonly title: string;
  readonly hash?: string;
  readonly timeoutMs?: number;
  readonly interactive?: boolean;
}

interface MountedDevice {
  readonly frame: HTMLElement;
  readonly windowId: string;
  close(): void;
}

export interface DeviceHandle {
  readonly instanceId: string;
  /** Positioned by Studio. Holds either the device frame or its canvas. */
  readonly frame: HTMLElement;
  /** sha256 of the mounted artifact (hex). */
  readonly hash: string;
  send(payload: unknown): void;
  onMessage(cb: (payload: unknown) => void): void;
  onClosed(cb: (reason: string) => void): void;
  close(): void;
}

interface Sink {
  readonly peer: Promise<{ port: MessagePort; close(): void }>;
  readonly controller: AbortController;
  channels: number;
}

interface Pending {
  readonly sink: Sink;
  readonly target: string;
  readonly resolve: (channelId: string) => void;
  readonly reject: (err: Error) => void;
}

interface Route {
  readonly sink: Sink;
  readonly target: string;
  retire(reason?: string): void;
  message?: (p: unknown) => void;
  closed?: (r: string) => void;
  buffer: unknown[];
}

/** A no-op kehto adapter: devices get no relays, no signer, no network. Only INC matters. */
function nullAdapter() {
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
    onNappletRevoked(info: { reason: string }) {
      if (info.reason !== 'host') console.warn('[wubl] device revoked', info);
    },
    filterNappletMessage: () => 'dispatch',
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class DeviceHost {
  private readonly container: HTMLElement;
  private readonly hostHash: string;
  private readonly adapter: ReturnType<typeof nullAdapter>;
  private readonly bridge: ReturnType<typeof createShellBridge>;
  private readonly sinks: Sink[] = [];
  private readonly routes = new Map<string, Route>(); // channelId → route
  private readonly pending = new Map<string, Pending>(); // open request id → promise
  private seq = 0;

  /** `container` holds the device frames; the studio positions them (surfaces) with CSS, never by moving them in the DOM. */
  constructor(container: HTMLElement, hostHash: string) {
    this.container = container;
    this.hostHash = hostHash;
    this.adapter = nullAdapter();
    this.bridge = createShellBridge(this.adapter as never);
    window.addEventListener('message', this.bridge.handleMessage);
  }

  private newSink(): Sink {
    // Kehto assigns each instance a separate endpoint, even for the same host build.
    const controller = new AbortController();
    const sink: Sink = {
      controller, channels: 0,
      peer: this.bridge.attachHostPeer({ dTag: 'wubl-host', aggregateHash: this.hostHash, signal: controller.signal }).then(peer => {
        peer.port.onmessage = (e) => this.onSink(sink, peer.port, e.data);
        return peer;
      }),
    };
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

  private releaseSink(sink: Sink): void {
    if (--sink.channels) return;
    this.sinks.splice(this.sinks.indexOf(sink), 1);
    sink.controller.abort();
    void sink.peer.then(peer => peer.close(), () => {});
  }

  private onSink(sink: Sink, port: MessagePort, m: Record<string, unknown>): void {
    switch (m.type) {
      case 'inc.channel.opened':
        // Wubl only drives channels it initiated. Decline reverse opens.
        port.postMessage({ type: 'inc.channel.close', channelId: m.channelId });
        return;
      case 'inc.channel.open.result': {
        const p = this.pending.get(String(m.id));
        if (p?.sink !== sink) return;
        this.pending.delete(String(m.id));
        if (m.error || typeof m.channelId !== 'string') p.reject(new Error(String(m.error ?? 'channel open failed')));
        else if (m.peer !== undefined && m.peer !== p.target) p.reject(new Error('unexpected channel peer'));
        else p.resolve(m.channelId);
        return;
      }
      case 'inc.channel.event': {
        const r = this.routes.get(String(m.channelId));
        if (r?.sink !== sink || m.sender !== r.target) return;
        if (r.message) r.message(m.payload);
        else if (r.buffer.length >= 64) r.retire('unclaimed channel backlog');
        else r.buffer.push(m.payload);
        return;
      }
      case 'inc.channel.closed': {
        const id = String(m.channelId);
        const r = this.routes.get(id);
        if (r?.sink === sink) r.retire(String(m.reason ?? 'closed'));
      }
    }
  }

  private async mountWeb(instanceId: string, html: string, hash: string, opts: MountOptions): Promise<MountedDevice> {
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
    let unobserve: (() => void) | undefined;
    const close = () => {
      unobserve?.();
      this.bridge.revokeNapplet(windowId);
      frame.remove();
    };
    try {
      originRegistry.register(frame.contentWindow as Window, windowId, identity as never);
      const env = resolveShellEnvironment(this.adapter as never, identity as never);
      originRegistry.setEnvironment(frame.contentWindow as Window, env);
      unobserve = this.bridge.observeFrame(frame, windowId);
      frame.srcdoc = prepareNappletSrcdoc(html, { domains: [...env.capabilities.domains] });
      const deadline = performance.now() + (opts.timeoutMs ?? 8000);
      while (!this.bridge.runtime.getIncEndpointId(windowId)) {
        if (performance.now() > deadline) throw new Error(`${opts.title}: device did not start`);
        await new Promise((r) => setTimeout(r, 15));
      }
      return { frame, windowId, close };
    } catch (error) {
      close();
      throw error;
    }
  }

  private async mountWasm(instanceId: string, artifact: WasmArtifact, hash: string, opts: MountOptions, onFailure: (err: Error) => void): Promise<MountedDevice> {
    const frame = document.createElement('div');
    frame.dataset.instance = instanceId;
    frame.dataset.projection = 'wasm';
    if (opts.interactive) frame.dataset.interactive = 'true';
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', opts.title);
    frame.append(canvas);
    this.container.append(frame);
    try {
      const { prepareWasm } = await import('@napplet/wasm');
      const bytes = Uint8Array.from(atob(artifact.base64), c => c.charCodeAt(0));
      const guest = await this.bridge.mountWasm({
        prepareWasm, bytes, manifest: artifact.manifest, trustedLocalHash: hash,
        domains: ['inc'], canvas, onFailure, timeoutMs: opts.timeoutMs ?? 8000,
      });
      return { frame, windowId: guest.windowId, close: () => { guest.close(); frame.remove(); } };
    } catch (error) {
      frame.remove();
      throw error;
    }
  }

  /** Open the same shell-initiated channel for either projection. The guest sends `hello` on it. */
  async mount(instanceId: string, artifact: string | WasmArtifact, opts: MountOptions): Promise<DeviceHandle> {
    const hash = opts.hash ?? (typeof artifact === 'string' ? await sha256Hex(artifact) : undefined);
    if (!hash) throw new Error('Missing bundled module hash');
    const reqId = `open-${++this.seq}`;
    // Failures can arrive before admission, during channel open or after
    // the route starts delivering messages.
    const session: { failure?: Error; route?: Route } = {};
    const fail = (err: Error) => {
      session.failure = err;
      this.pending.get(reqId)?.reject(err);
      session.route?.retire(err.message);
    };
    const guest = typeof artifact === 'string'
      ? await this.mountWeb(instanceId, artifact, hash, opts)
      : await this.mountWasm(instanceId, artifact, hash, opts, fail);
    const target = this.bridge.runtime.getIncEndpointId(guest.windowId);
    if (session.failure || !target) {
      guest.close();
      throw session.failure ?? new Error(`${opts.title}: endpoint unavailable`);
    }
    const sink = this.reserveSink();
    let port: MessagePort;
    let channelId: string;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      // Include admission of the shared peer in the deadline. A guest trap
      // can reject this request even while admission is still pending.
      channelId = await new Promise<string>((resolve, reject) => {
        this.pending.set(reqId, { sink, target, resolve, reject });
        timeout = setTimeout(() => reject(new Error(`${opts.title}: channel open timed out`)), opts.timeoutMs ?? 8000);
        void sink.peer.then(({ port }) => {
          if (this.pending.has(reqId)) port.postMessage({ type: 'inc.channel.open', id: reqId, target });
        }).catch(reject);
      });
      ({ port } = await sink.peer);
      if (session.failure) throw session.failure;
    } catch (error) {
      this.releaseSink(sink);
      guest.close();
      throw error;
    } finally {
      clearTimeout(timeout);
      this.pending.delete(reqId);
    }
    let terminal: string | undefined;
    const route: Route = {
      sink, target, buffer: [],
      retire: (reason) => {
        // A trap, peer close and Studio disposal may all retire the same guest.
        if (this.routes.get(channelId) !== route) return;
        this.routes.delete(channelId);
        route.buffer.length = 0;
        if (reason === undefined) port.postMessage({ type: 'inc.channel.close', channelId });
        this.releaseSink(sink);
        guest.close();
        terminal = reason;
        if (terminal !== undefined) route.closed?.(terminal);
      },
    };
    session.route = route;
    this.routes.set(channelId, route);

    return {
      instanceId,
      frame: guest.frame,
      hash,
      send: (payload) => {
        if (this.routes.get(channelId) === route) port.postMessage({ type: 'inc.channel.emit', channelId, payload });
      },
      onMessage: (cb) => {
        route.message = cb;
        const buffered = route.buffer.splice(0);
        for (const p of buffered) cb(p);
      },
      onClosed: (cb) => {
        route.closed = cb;
        if (terminal !== undefined) cb(terminal);
      },
      close: () => route.retire(),
    };
  }
}
