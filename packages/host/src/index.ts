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
 * Runtime and sink worker placements are explicit experiments. Kehto worker
 * placement requires the endpoint lookup from kehto/web#572; without it the
 * host falls back to the main runtime. The default uses the original path.
 */
import { StageNotice, pruneDue, sinkExpired, sinkExpiry, stageNotice } from '@wubl/engine/lifecycle';
import { engineWorker } from '@wubl/engine/worker';
import { ownedBuffer } from './pcm.ts';
export { checkedBlock } from './pcm.ts';
import { createDeviceHandle, type DeviceHandle, type DeviceRoute } from './device-handle.ts';
export type { DeviceHandle } from './device-handle.ts';
import { openMixerRoute, resolveStages, validChainRequest, type ChainStageRequest } from './sink-chain-request.ts';
import { cleanupDeviceFrame, prepareDeviceFrame } from './sink-frame.ts';
import { SinkRecovery } from './sink-reconnect.ts';
import { SinkMonitor } from './sink-monitor.ts';
import type { ChainBlock, Stage } from './sink-worker-core.ts';
import { readEnvelope, readWorkerMessage, type HostWorkerMessage, type WorkerHostMessage } from './worker-protocol.ts';
import { createShellBridge, originRegistry, resolveShellEnvironment } from '@kehto/shell';

export { resolveDevice, verifyDevice, assertEventMatches, isNappletAddress, DEFAULT_RELAYS, type ResolvedDevice, type DeviceCopy } from './resolve.ts';

const CHANNELS_PER_SINK = 30;

interface Sink {
  readonly port: MessagePort;
  readonly id: number;
  readonly windowId: string;
  readonly frame: HTMLIFrameElement;
  channels: number;
}

interface Pending {
  readonly resolve: (channelId: string) => void;
  readonly reject: (err: Error) => void;
}

type Route = DeviceRoute<Sink>;

type ShellBridge = ReturnType<typeof createShellBridge>;
type WorkerEndpointBridge = ShellBridge & { getIncEndpointId(id: string): Promise<string | null> };
function hasWorkerEndpointLookup(bridge: ShellBridge): bridge is WorkerEndpointBridge {
  return 'getIncEndpointId' in bridge && typeof bridge.getIncEndpointId === 'function';
}

function renderPayload(value: unknown): { type?: unknown; t0?: unknown; input?: unknown } | null {
  return value !== null && typeof value === 'object' ? value as { type?: unknown; t0?: unknown; input?: unknown } : null;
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
  private sinkSeq = 0;
  private worker: Worker | MessagePort | null = null;
  private sinkWorkerFailureCount = 0;
  private readonly handles = new WeakMap<DeviceHandle, Route>();
  private readonly chains = new Map<number, { done: (reply: ChainReply) => void; onSlow?: (stage: number) => void; keys: string[]; channels: string[]; track: number; expires: number }>();
  private readonly sinkMonitor: SinkMonitor;
  private readonly sinkRecovery: SinkRecovery<Route, Sink>;
  private readonly inFlight = new Set<string>();
  private readonly retired = new Map<string, number>();
  private chainSeq = 0;
  private readonly normal = new Map<string, number>();
  private readonly activeChannels = new Map<string, number>();
  private lastPrune = 0;

  /** `container` holds the device frames; the studio positions them (surfaces) with CSS, never by moving them in the DOM. */
  constructor(container: HTMLElement, options: {sinkWorker?: boolean; runtimeWorker?: boolean} = {}) {
    this.container = container;
    this.sinkMonitor = new SinkMonitor({
      worker: () => this.worker,
      ping: id => this.worker?.postMessage({ t:'ping', id } satisfies HostWorkerMessage),
      failed: reason => this.workerFailed(reason),
      wallCheck: () => this.checkSinkExpiry(),
      idle: () => !this.chains.size && !this.normal.size,
    });
    this.adapter = nullAdapter((info) => console.warn('[wubl] device revoked', info));
    let bridge: ReturnType<typeof createShellBridge> | undefined;
    if (options.runtimeWorker) {
      try {
        const { filterNappletMessage: _dispatch, ...workerAdapter } = this.adapter;
        const createWorker = () => engineWorker(new Worker(new URL('./runtime-sink-worker.ts', import.meta.url), {
          type: 'module', name: 'wubl-runtime-sink',
        })) as never;
        const candidate = createShellBridge(workerAdapter as never, { experimental: {
          runtimePlacement: 'worker', ...(options.sinkWorker ? { runtimeWorker: { createWorker } } : {}),
        } });
        if (hasWorkerEndpointLookup(candidate)) bridge = candidate;
        else { candidate.destroy(); console.warn('[wubl] Kehto worker endpoint lookup unavailable; using main runtime'); }
      } catch (e) { console.warn('[wubl] Kehto worker unavailable; using main runtime', e); }
    }
    this.bridge = bridge ?? createShellBridge(this.adapter as never);
    this.sinkRecovery = this.createSinkRecovery();
    if (options.sinkWorker) this.connectSink(!!bridge);
    window.addEventListener('message', this.bridge.handleMessage);
  }

  private connectSink(combined: boolean) {
    if (combined) {
      const {port1, port2} = new MessageChannel();
      try {
        this.bridge.attachMediaPort('runtime', 'wubl-sink-control', port2);
        this.worker = port1;
      } catch (error) {
        port1.close();
        port2.close();
        console.warn('[wubl] combined sink unavailable; trying independent sink', error);
      }
    }
    if (!this.worker) {
      try {
        const worker = engineWorker(new Worker(new URL('./sink-worker.ts', import.meta.url), { type: 'module', name: 'wubl-sink' }));
        worker.onerror = () => this.workerFailed('sink worker failed');
        this.worker = worker;
      } catch (error) { console.warn('[wubl] sink worker unavailable; using main sink', error); return; }
    }
    const receive = (event: MessageEvent<unknown>) => this.onWorker(event.data);
    this.worker.onmessage = receive;
    this.worker.onmessageerror = () => this.workerFailed('sink worker message could not be decoded');
    this.sinkMonitor.watchWorker(this.worker, !('terminate' in this.worker));
  }

  private createSinkRecovery(): SinkRecovery<Route, Sink> {
    return new SinkRecovery({
      routes: () => [...this.routes.values()],
      normalKeys: () => this.normal.keys(),
      takeSinks: () => this.sinks.splice(0),
      finishChains: reason => { for (const id of [...this.chains.keys()]) this.finishChain(id, {ms:[],error:reason}); },
      rejectPending: reason => {
        for (const pending of this.pending.values()) pending.reject(new Error(reason));
        this.pending.clear();
      },
      clearRoutes: () => { this.routes.clear(); this.normal.clear(); this.activeChannels.clear(); },
      closeSink: sink => {
        try { this.bridge.revokeNapplet(sink.windowId); sink.frame.remove(); return true; }
        catch (error) { sink.frame.remove(); console.warn('[wubl] could not close a failed sink endpoint', error); return false; }
      },
      reserveSink: () => this.reserveSink(),
      findTarget: (route, deadline) => this.findEndpoint(route.windowId, route.title, deadline),
      openChannel: (route, sink, target, deadline) => this.openChannel(sink, target, route.title, deadline),
      releaseSink: sink => { sink.channels = Math.max(0, sink.channels - 1); },
      closeStaleChannel: (sink, channelId) => this.postSink(sink, {type:'inc.channel.close',channelId}),
      attach: (route, sink, channelId) => this.attachRecoveredRoute(route, sink, channelId),
      dispose: (route, reason) => this.disposeRoute(route, reason),
    });
  }

  private attachRecoveredRoute(route: Route, sink: Sink, channelId: string): void {
    this.routes.delete(route.channelId);
    route.sink = sink;
    route.channelId = channelId;
    route.reconnecting = false;
    this.routes.set(channelId, route);
    try { route.reconnectedCallback?.(); }
    catch (error) { console.error('[wubl] reconnect callback failed', error); }
  }

  private disposeRoute(route: Route, reason: string): void {
    if (route.disposed) return;
    this.routes.delete(route.channelId);
    route.reconnecting = false;
    route.disposed = true;
    route.reconnectGeneration++;
    cleanupDeviceFrame(this.bridge, route);
    try { route.closed?.(reason); }
    catch (error) { console.error('[wubl] close callback failed', error); }
  }

  private newSink(): Sink {
    const id = this.sinkSeq++;
    const inert = document.createElement('iframe');
    inert.style.display = 'none';
    inert.title = 'wubl shell endpoint';
    document.body.append(inert);
    const windowId = `wubl-sink-${id}`;
    const identity = { dTag: windowId, aggregateHash: 'f'.repeat(63) + String(id % 10) };
    originRegistry.register(inert.contentWindow as Window, windowId, identity as never);
    originRegistry.setEnvironment(inert.contentWindow as Window, resolveShellEnvironment(this.adapter as never, identity as never));
    const mc = new MessageChannel();
    this.bridge.handleMessage(new MessageEvent('message', { data: { type: 'napplet.hello' }, source: inert.contentWindow, origin: 'null', ports: [mc.port2] }));
    const sink: Sink = { port: mc.port1, id, windowId, frame: inert, channels: 0 };
    if (this.worker) {
      try { this.worker.postMessage({t:'attach', sink:sink.id, port:mc.port1}, [mc.port1]); }
      catch { this.workerFailed('could not transfer sink to worker'); mc.port1.onmessage = (e) => this.onSink(sink, e.data); }
    } else mc.port1.onmessage = (e) => this.onSink(sink, e.data);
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

  private onSink(_sink: Sink, value: unknown): void {
    const m = readEnvelope(value);
    if (!m) return;
    switch (m.type) {
      case 'inc.channel.open.result': {
        const p = this.pending.get(String(m.id));
        if (!p) { if (typeof m.channelId === 'string') this.postSink(_sink, {type:'inc.channel.close',channelId:m.channelId}); return; }
        this.pending.delete(String(m.id));
        if (m.error || typeof m.channelId !== 'string') p.reject(new Error(String(m.error ?? 'channel open failed')));
        else p.resolve(m.channelId);
        return;
      }
      case 'inc.channel.event': {
        const r = this.routes.get(String(m.channelId));
        if (!r) return;
        const payload = renderPayload(m.payload);
        if (this.worker && payload?.type === 'block') this.normal.delete(`${String(m.channelId)}:${String(payload.t0)}`);
        if (r.message) r.message(m.payload);
        else r.buffer.push(m.payload);
        this.sinkMonitor.stopWhenIdle();
        return;
      }
      case 'inc.channel.closed': {
        const id = String(m.channelId);
        const r = this.routes.get(id);
        if (!r) return;
        this.routes.delete(id);
        r.sink.channels--;
        if (r.reconnecting) return;
        r.closed?.(String(m.reason ?? 'closed'));
      }
    }
  }

  /**
   * Mount device bytes as a sandboxed napplet and open the shell's channel to it.
   * Resolves once the channel is open; the device then sends `hello` on it.
   */
  async mount(instanceId: string, html: string, opts: { title: string; hash?: string; dTag?: string; timeoutMs?: number; interactive?: boolean }): Promise<DeviceHandle> {
    const hash = opts.hash ?? (await sha256Hex(html));
    const mounted = prepareDeviceFrame({container:this.container,bridge:this.bridge,adapter:this.adapter,sequence:++this.seq,instanceId,html,
      title:opts.title,hash,dTag:opts.dTag,interactive:opts.interactive===true});
    const deadline = performance.now() + (opts.timeoutMs ?? 8000);
    let target: string;
    try { target = await this.findEndpoint(mounted.windowId, opts.title, deadline); }
    catch (error) { cleanupDeviceFrame(this.bridge, mounted); throw error; }
    let sink: Sink;
    try { sink = this.reserveSink(); }
    catch (error) { cleanupDeviceFrame(this.bridge, mounted); throw error; }
    let channelId: string;
    try { channelId = await this.openChannel(sink, target, opts.title, deadline); }
    catch (error) { sink.channels--; cleanupDeviceFrame(this.bridge, mounted); throw error; }
    const route: Route = { sink, channelId, title:opts.title, windowId:mounted.windowId, buffer:[], frame:mounted.frame,
      unobserve:mounted.unobserve, reconnecting:false, reconnectGeneration:0, disposed:false };
    this.routes.set(channelId, route);
    return this.createHandle({ instanceId, hash, route });
  }

  private async findEndpoint(windowId: string, title: string, deadline: number): Promise<string> {
    const endpoint = async () => this.bridge.runtimePlacement === 'worker' && hasWorkerEndpointLookup(this.bridge)
      ? this.bridge.getIncEndpointId(windowId) : this.bridge.runtime.getIncEndpointId(windowId);
    let target: string | null | undefined;
    while (!(target = await this.lookupEndpoint(endpoint, title, deadline))) {
      if (performance.now() > deadline) throw new Error(`${title}: device did not start`);
      await new Promise((r) => setTimeout(r, 15));
    }
    return target;
  }

  private async lookupEndpoint(endpoint: () => Promise<string | null | undefined>, title: string, deadline: number): Promise<string | null | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([endpoint(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${title}: endpoint lookup timed out`)), Math.max(1, deadline - performance.now()));
      })]);
    } finally { if (timer) clearTimeout(timer); }
  }

  private openChannel(sink: Sink, target: string, title: string, deadline: number): Promise<string> {
    const reqId = `open-${++this.seq}`;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(reqId); reject(new Error(`${title}: channel open timed out`)); }, Math.max(1, deadline - performance.now()));
      this.pending.set(reqId, { resolve: id => { clearTimeout(timer); resolve(id); }, reject: error => { clearTimeout(timer); reject(error); } });
      try { this.postSink(sink, { type: 'inc.channel.open', id: reqId, target }); }
      catch (error) { clearTimeout(timer); this.pending.delete(reqId); reject(error); }
    });
  }

  private createHandle({ instanceId, hash, route }: {
    instanceId: string; hash: string; route: Route;
  }): DeviceHandle {
    const handle = createDeviceHandle({
      instanceId, hash, route,
      send: (current, payload, handOffInput) => this.sendRoute(current, payload, handOffInput),
      close: current => this.closeRoute(current),
    });
    this.handles.set(handle, route);
    return handle;
  }

  private sendRoute(route: Route, payload: unknown, handOffInput: boolean): void {
    if (route.reconnecting || route.disposed) throw new Error('device channel is reconnecting or closed');
    const value = renderPayload(payload);
    if (this.worker && value?.type === 'render') {
      const key = `${route.channelId}:${String(value.t0)}`;
      if ((this.retired.get(key) ?? 0) <= Date.now()) this.retired.delete(key);
      if (this.inFlight.has(key) || this.retired.has(key)) throw new Error('render conflicts with a worker chain');
      this.prune(Date.now());
      this.normal.set(key, Date.now() + 5000);
    }
    const input = handOffInput && value?.type === 'render' ? ownedBuffer(value.input) : undefined;
    this.postSink(route.sink, {type:'inc.channel.emit',channelId:route.channelId,payload}, input);
    if (this.worker && value?.type === 'render') this.sinkMonitor.start();
  }

  private closeRoute(route: Route): void {
    if (route.disposed) return;
    const reconnecting = route.reconnecting;
    route.disposed = true;
    route.reconnecting = false;
    route.reconnectGeneration++;
    if (this.routes.get(route.channelId) === route) {
      this.routes.delete(route.channelId);
      if (!reconnecting) {
        this.worker?.postMessage({t:'retire',sink:route.sink.id,channel:route.channelId});
        for (const key of this.normal.keys()) if (key.startsWith(route.channelId + ':')) this.normal.delete(key);
        route.sink.channels--;
        this.postSink(route.sink, {type:'inc.channel.close',channelId:route.channelId});
      }
      this.sinkMonitor.stopWhenIdle();
    }
    cleanupDeviceFrame(this.bridge, route);
  }

  get runtimePlacement() { return this.bridge.runtimePlacement ?? 'main'; }
  get sinkWorkerFailures() { return this.sinkWorkerFailureCount; }
  getRuntimeWorkerStats() { return this.bridge.getRuntimeWorkerStats?.() ?? Promise.resolve(null); }

  /** Feed monotonic wall-time milliseconds from the audio clock while the sink worker is enabled. */
  advanceSink(now: number): void {
    this.sinkMonitor.advance(now, this.chains.size > 0 || this.normal.size > 0);
  }

  private postSink(sink: Sink, message: unknown, input?: ArrayBuffer): void {
    const port = this.worker ?? sink.port;
    const envelope = this.worker ? { t: 'send', sink: sink.id, message } : message;
    if (input) port.postMessage(envelope, [input]);
    else port.postMessage(envelope);
  }

  /** A dedicated mixer command port: transferred and no longer usable on the caller's thread. */
  attachMixer(port: MessagePort, transfer = true): void {
    if (!this.worker) throw new Error('sink worker unavailable');
    this.worker.postMessage({t:'mixer',port,transfer}, [port]);
  }

  sendChain(stages: readonly ChainStageRequest<DeviceHandle>[], block: ChainBlock, done: (reply: ChainReply) => void, openMixer?: () => number | undefined, onSlow?: (stage: number) => void): boolean {
    if (!this.worker || !validChainRequest(stages, block) || this.chains.size >= 2048) return false;
    const resolved = resolveStages(stages, handle => {
      const route = this.handles.get(handle);
      if (!route || route.reconnecting || route.disposed || this.routes.get(route.channelId) !== route
          || (this.activeChannels.get(route.channelId) ?? 0) >= 32) return null;
      return { sink:route.sink.id, channel:route.channelId };
    });
    if (!resolved) return false;
    const now = Date.now();
    this.prune(now);
    const keys = resolved.map(s => `${s.channel}:${block.t0}`);
    if (keys.some(k => this.inFlight.has(k) || this.retired.has(k) || this.normal.has(k))) return false;
    const adjusted = openMixerRoute(block, openMixer);
    if (!adjusted) return false;
    if (!this.postChain(resolved, adjusted, ++this.chainSeq)) return false;
    this.rememberChain({ id: this.chainSeq, stages: resolved, keys, block: adjusted, done, onSlow, now });
    this.sinkMonitor.start();
    return true;
  }

  private postChain(stages: Stage[], block: ChainBlock, id: number): boolean {
    try { this.worker?.postMessage({ t: 'chain', id, stages, block }); return true; }
    catch { return false; }
  }

  private rememberChain({ id, stages, keys, block, done, onSlow, now }: {
    id: number; stages: Stage[]; keys: string[]; block: ChainBlock; done: (reply: ChainReply) => void;
    onSlow?: (stage: number) => void; now: number;
  }) {
    for (const key of keys) this.inFlight.add(key);
    const channels = stages.map((stage) => stage.channel);
    for (const channel of channels) this.activeChannels.set(channel, (this.activeChannels.get(channel) ?? 0) + 1);
    const expires = sinkExpiry(now, block.slowAfterMs ?? 0);
    this.chains.set(id, { done, onSlow, keys, channels, track: block.track, expires });
  }

  /** A device selects its authorized chains across mixer rings. */
  cancelChains(track?: number, device?: DeviceHandle): void {
    const route = device === undefined ? undefined : this.handles.get(device);
    if (device !== undefined && (!route || route.disposed || route.reconnecting || this.routes.get(route.channelId) !== route)) return;
    const matches = [...this.chains].filter(([, row]) => route ? row.channels.includes(route.channelId) : track === undefined || row.track === track);
    if (route && !matches.length) return;
    const message: HostWorkerMessage = route ? {t:'cancelJobs',ids:matches.map(([id]) => id)} : {t:'cancel',track};
    this.worker?.postMessage(message);
    for (const [id] of matches) this.finishChain(id, {ms:[],error:'cancelled'});
  }

  private finishChain(id: number, reply: ChainReply) {
    const row = this.chains.get(id); if (!row) return;
    this.chains.delete(id);
    for (const key of row.keys) { this.inFlight.delete(key); if (reply.error) this.retired.set(key, Date.now() + 3000); }
    for (const channel of row.channels) { const n = (this.activeChannels.get(channel) ?? 1) - 1; if (n) this.activeChannels.set(channel, n); else this.activeChannels.delete(channel); }
    try { row.done(reply); } catch (e) { console.error('[wubl] chain callback failed', e); }
    this.sinkMonitor.stopWhenIdle();
  }

  private prune(now: number) {
    if (!pruneDue(now, this.lastPrune)) return;
    this.lastPrune = now;
    for (const [k, until] of this.retired) if (until <= now) this.retired.delete(k);
    for (const [k, until] of this.normal) if (until <= now) this.normal.delete(k);
  }

  private checkSinkExpiry() {
    const now = Date.now();
    this.prune(now);
    if ([...this.chains.values()].some(row => sinkExpired(now, row.expires))) this.workerFailed('sink worker unresponsive');
  }

  private onWorker(value: unknown) {
    if (!this.worker) return;
    const message = readWorkerMessage(value);
    if (!message) return;
    this.sinkMonitor.progress();
    if (message.t === 'pong') {
      return;
    }
    if (message.t === 'sinkError') {
      if (this.sinks[message.sink]?.channels) this.workerFailed(message.reason);
      return;
    }
    if (message.t === 'done') this.finishChain(message.id, {
      ms: message.ms,
      ...(message.error ? {error:message.error} : {}),
      ...(message.stage === undefined ? {} : {stage:message.stage}),
      ...(message.pcm === undefined ? {} : {pcm:message.pcm}),
    });
    else if (message.t === 'slow' || message.t === 'stalled') this.handleSlowMessage(message);
    else if (message.t === 'sink') { const sink = this.sinks[message.sink]; if (sink) this.onSink(sink, message.message); }
  }

  private handleSlowMessage(message: Extract<WorkerHostMessage, { t: 'slow' | 'stalled' }>) {
    const row = this.chains.get(message.id);
    if (!row) return;
    const at = message.t === 'stalled' && typeof message.at === 'number' ? message.at : undefined;
    const notice = stageNotice(message.stage, row.channels.length, at, Date.now());
    if (notice === StageNotice.Ignore) return;
    if (notice === StageNotice.Confirm) {
      this.worker?.postMessage({ t: 'confirmSlow', id: message.id, stage: message.stage } satisfies HostWorkerMessage);
      return;
    }
    try { row.onSlow?.(message.stage); } catch (e) { console.error('[wubl] slow-stage callback failed', e); }
  }

  private workerFailed(reason: string) {
    const worker = this.worker; if (!worker) return;
    this.sinkWorkerFailureCount++;
    this.sinkMonitor.stop();
    this.worker = null;
    if ('terminate' in worker) worker.terminate(); else worker.close();
    this.sinkRecovery.fail(reason);
  }
}

export interface ChainReply { ms: (number | null)[]; pcm?: Float32Array; error?: string; stage?: number }
