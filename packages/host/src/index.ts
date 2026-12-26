/** One admitted processor per private route. A channel key never grants a guest access. */
import { StageNotice, pruneDue, sinkExpired, sinkExpiry, stageNotice } from '@wubl/engine/lifecycle';
import { engineWorker } from '@wubl/engine/worker';
import { WUBL_FLOW } from '@wubl/protocol';
import { createShellBridge } from '@kehto/shell';
import { attachControl, nullAdapter, type ShellBridge } from './napplet-adapter.ts';
import { ownedBuffer } from './pcm.ts';
import { createDelivery, createDeviceHandle, type DeviceHandle, type DeviceRoute } from './device-handle.ts';
import { DeviceFlows, type DeviceNotice, type DeviceTransport, type RenderControl } from './device-flow.ts';
import { record, readRenderInterval, workerEnvelope } from './device-payload.ts';
import { RuntimeDeviceClient } from './runtime-device-flows.ts';
import { admitStageEvents, openMixerRoute, resolveStages, validChainRequest, type ChainStageRequest } from './sink-chain-request.ts';
import { prepareFlow } from './flow-mount.ts';
import {
  assertBinding, checkLegacyInteraction, message, registerDevice, settleRegistration, sha256Hex,
  type DeviceMountOptions, type Pending,
} from './device-registration.ts';
import { DeviceSamples } from './device-samples.ts';
import { prepareDeviceFrame } from './sink-frame.ts';
import { recoverRoutes } from './sink-reconnect.ts';
import { SinkMonitor } from './sink-monitor.ts';
import type { ChainBlock, Stage } from './sink-worker-core.ts';
import { readWorkerMessage, type HostWorkerMessage, type WorkerHostMessage } from './worker-protocol.ts';

export { checkedBlock } from './pcm.ts';
export { workerEligible } from './flow-placement.ts';
export { checkDeviceAudio } from './device-trial.ts';
export { listenDevice, type DeviceHandle } from './device-handle.ts';
export { sha256Hex, type DeviceMountOptions } from './device-registration.ts';
export { resolveDevice, verifyDevice, assertEventMatches, isNappletAddress, DEFAULT_RELAYS, type ResolvedDevice, type DeviceCopy, type ArtifactPin, DeviceUnavailableError } from './resolve.ts';

type ActiveChain = {
  done: (reply: ChainReply) => void; onSlow?: (stage: number) => void; keys: string[]; channels: string[];
  track: number; t0: number; frames: number; expires: number;
  deliveryFailed?: true;
};

export class DeviceHost {
  private readonly legacyWindows = new WeakSet<MessageEventSource>();
  private readonly adapter: ReturnType<typeof nullAdapter>;
  private readonly bridge: ShellBridge;
  private readonly local = new DeviceFlows(notice => this.receive(notice));
  private page?: DeviceFlows;
  private flows: DeviceFlows | RuntimeDeviceClient = this.local;
  private readonly routes = new Map<string, DeviceRoute>();
  private readonly pending = new Map<string, Pending>();
  private seq = 0;
  private worker: Worker | MessagePort | null = null;
  private runtimeFailure?: string;
  private sinkWorkerFailureCount = 0;
  private readonly handles = new WeakMap<DeviceHandle, DeviceRoute>();
  private readonly chains = new Map<number, ActiveChain>();
  private readonly sinkMonitor: SinkMonitor;
  private readonly inFlight = new Set<string>();
  private readonly retired = new Map<string, number>();
  private chainSeq = 0;
  private readonly normal = new Map<string, number>();
  private readonly remoteInterval = { t0: 0, frames: 0 };
  private offlineEpoch = 0;
  private readonly activeChannels = new Map<string, number>();
  private lastPrune = 0;

  /** The studio positions device surfaces with CSS, never by moving frames in the DOM. */
  constructor(private readonly container: HTMLElement, options: {sinkWorker?: boolean; runtimeWorker?: boolean} = {}) {
    this.sinkMonitor = new SinkMonitor({
      worker: () => this.worker,
      ping: id => this.worker?.postMessage({ t:'ping', id } satisfies HostWorkerMessage),
      failed: reason => this.workerFailed(reason),
      wallCheck: () => this.checkSinkExpiry(),
      idle: () => !this.chains.size && !this.normal.size,
    });
    this.adapter = nullAdapter(this.local, () => this.flows === this.local);
    this.local.chainResult = (id, channel, payload, validated) => {
      const buffer = ownedBuffer(record(payload)?.pcm);
      this.worker?.postMessage({ t: 'result', id, channel, payload, validated } satisfies HostWorkerMessage, buffer ? [buffer] : []);
    };
    this.local.chainFailure = (id, channel, error) => {
      this.worker?.postMessage({ t: 'failure', id, channel, error } satisfies HostWorkerMessage);
    };
    const bridge = options.runtimeWorker ? this.runtimeBridge(!!options.sinkWorker) : undefined;
    this.bridge = bridge ?? createShellBridge(this.adapter);
    if (options.sinkWorker) this.connectSink();
    window.addEventListener('message', this.legacyMessage);
  }

  private runtimeBridge(combined: boolean): ShellBridge | undefined {
    try {
      const { filterNappletMessage: _dispatch, ...workerAdapter } = this.adapter;
      const createWorker = () => engineWorker(new Worker(new URL('./runtime-sink-worker.ts', import.meta.url), {
        type: 'module', name: 'wubl-runtime-sink',
      }));
      const bridge = createShellBridge(workerAdapter, { experimental: {
        runtimePlacement: 'worker', ...(combined ? { runtimeWorker: { createWorker } } : {}),
      } });
      if (!combined || bridge.runtimePlacement !== 'worker') return bridge;
      let control: MessagePort | undefined;
      try {
        control = attachControl(bridge, 'wubl-sink-control');
        const devices = attachControl(bridge, 'wubl-device-control');
        this.flows = new RuntimeDeviceClient(devices, notice => this.receive(notice), reason => this.runtimeLost(reason));
        this.worker = control;
        return bridge;
      } catch (error) {
        control?.close();
        bridge.destroy();
        console.warn('[wubl] combined sink unavailable; trying independent sink', error);
        return this.runtimeBridge(false);
      }
    } catch (error) { console.warn('[wubl] Kehto worker unavailable; using main runtime', error); }
  }

  private connectSink() {
    if (!this.worker) {
      try {
        const worker = engineWorker(new Worker(new URL('./sink-worker.ts', import.meta.url), { type: 'module', name: 'wubl-sink' }));
        worker.onerror = () => this.workerFailed('sink worker failed');
        this.worker = worker;
      } catch (error) { console.warn('[wubl] sink worker unavailable; using main sink', error); return; }
    }
    this.worker.onmessage = (event: MessageEvent<unknown>) => this.onWorker(event.data);
    this.worker.onmessageerror = () => this.workerFailed('sink worker message could not be decoded');
    this.sinkMonitor.watchWorker(this.worker, !('terminate' in this.worker));
  }

  /** Only registered compatibility frames may ever reach Kehto. */
  private legacyMessage = (event: MessageEvent) => {
    if (event.source && this.legacyWindows.has(event.source)) this.bridge.handleMessage(event);
  };

  /** The admission decision precedes guest execution. An omitted selector is historical. */
  async mount(instanceId: string, source: string | Uint8Array, options: DeviceMountOptions): Promise<DeviceHandle> {
    options = { ...options };
    assertBinding(source, options);
    const { protocol = 'napplet', title, hash, dTag } = options;
    const legacyInteractive = options.legacyInteractivePin !== undefined;
    if (legacyInteractive) await checkLegacyInteraction(source, options);
    const digest = hash ?? await sha256Hex(String(source));
    if (this.runtimeFailure) throw new Error(this.runtimeFailure);
    const generation = ++this.seq;
    const windowId = `dev-${instanceId}-${generation}`;
    const common = { container: this.container, instanceId, windowId, hash: digest };
    return registerDevice({
      options, windowId, hash: digest, pending: this.pending,
      prepare: events => protocol === 'napplet' && typeof source === 'string'
        ? prepareDeviceFrame({ ...common, bridge: this.bridge, adapter: this.adapter, windows: this.legacyWindows,
          html: source, title, dTag, interactive: legacyInteractive && !options.callerTimed })
        : prepareFlow({ ...common, source, options, generation, events, transport: this.flows,
          page: typeof source === 'string' && !options.applicationPin && (this.worker || this.flows !== this.local) ? this.strictPage() : undefined }),
      install: route => this.install(route, instanceId, options),
      report: (route, payload) => this.receive({ t: 'message', channel: route.channelId, payload }),
      close: (route, reason) => this.closeRoute(route, reason),
    });
  }

  /** A worker cannot acknowledge a restricted display until the page accepts
   * every accompanying effect. Bind this strict session on the page at launch. */
  private strictPage() {
    this.page ??= new DeviceFlows(notice => this.receive(notice, this.page));
    this.page.control({ t: 'cancelOffline', epoch: this.offlineEpoch });
    return this.page;
  }

  private install(route: DeviceRoute, instanceId: string, options: DeviceMountOptions) {
    this.routes.set(route.channelId, route);
    if (options.callerTimed) this.renderControl({ t: 'callerTimed', channel: route.channelId }, route.presentation.page);
    const handle = createDeviceHandle({ instanceId, route,
      send: (r, payload, move) => this.sendRoute(r, payload, move),
      close: r => this.closeRoute(r),
    });
    this.handles.set(handle, route);
    return handle;
  }

  private receive(notice: DeviceNotice, owner = this.flows): boolean | void {
    if (notice.t === 'opened' || notice.t === 'refused') {
      return settleRegistration(notice, {
        pending: this.pending, routes: this.routes, owner, close: (route, reason) => this.closeRoute(route, reason),
      });
    }
    const route = this.routes.get(notice.channel);
    if (!route) return;
    if (notice.t === 'closed') { this.closeRoute(route, notice.reason); return; }
    if (route.reconnecting || route.disposed) return;
    if (notice.t === 'upload') {
      try { route.uploads?.respond(notice.request); }
      catch (error) { this.closeRoute(route, message(error)); }
      return;
    }
    if (notice.t0 !== undefined && !this.settleNormal(route, notice.t0)) return;
    if (notice.t === 'message' || notice.t === 'block') return this.deliver(route, notice);
  }

  private readonly deliver = createDelivery(() => this.offlineEpoch, (route, reason) => this.closeRoute(route, reason));

  private settleNormal(route: DeviceRoute, t0: number) {
    // Direct requests are already accounted for by the local FLOW service.
    if (route.presentation.page || !this.worker && this.flows === this.local) return true;
    const key = route.channelId + ':' + t0;
    const count = this.normal.get(key);
    if (!count) return false;
    route.queuedRenders--;
    if (count > 1) this.normal.set(key, count - 1);
    else this.normal.delete(key);
    this.sinkMonitor.stopWhenIdle();
    return true;
  }

  /** Follow the same queue as render requests, including during worker startup. */
  private renderControl(command: RenderControl, page?: DeviceTransport) {
    if (command.t === 'cancelOffline') this.page?.control(command);
    if (page || !this.worker) return (page ?? this.flows).control(command);
    try { this.worker.postMessage(command); }
    catch { this.workerFailed('render control unavailable'); }
  }

  /** Release every outstanding export credit, without touching live work or probes. */
  cancelOffline() { this.renderControl({ t: 'cancelOffline', epoch: ++this.offlineEpoch }); }

  private sendRoute(route: DeviceRoute, value: unknown, handOffInput: boolean): void {
    if (route.reconnecting || route.disposed) throw new Error('device flow is reconnecting or closed');
    const page = route.presentation.page;
    if (route.identity.protocol === 'flow' && record(value)?.type === 'sample.load') {
      route.uploads ??= new DeviceSamples(
        chunk => (page ?? this.flows).upload(route.channelId, chunk),
        () => this.closeRoute(route, 'sample transfer timed out'),
      );
      try { value = route.uploads.stage(value); }
      catch (error) { this.closeRoute(route, message(error)); throw error; }
    }
    if (page) return page.send(route.channelId, value, handOffInput);
    const owner = this.worker ?? this.flows;
    if (owner instanceof DeviceFlows) return owner.send(route.channelId, value, handOffInput);
    this.sendRemote(route, value, handOffInput, owner);
  }

  private sendRemote(route: DeviceRoute, value: unknown, move: boolean, owner: Worker | MessagePort | RuntimeDeviceClient) {
    const channel = route.channelId;
    const key = readRenderInterval(value, this.remoteInterval) && channel + ':' + this.remoteInterval.t0;
    const { payload, transfer } = workerEnvelope(value, route.identity.protocol === 'flow', move, key ? this.remoteInterval : undefined);
    if (route.disposed || route.reconnecting || route.channelId !== channel || owner !== (this.worker ?? this.flows))
      throw new Error('device flow changed during admission');
    if (key) {
      // Caller getters can spend the final credit while the envelope is built.
      if (route.queuedRenders + (this.activeChannels.get(channel) ?? 0) >= WUBL_FLOW.capacity) throw new Error('device pull refused');
      const now = Date.now();
      if ((this.retired.get(key) ?? 0) <= now) this.retired.delete(key);
      if (this.inFlight.has(key) || this.retired.has(key)) throw new Error('render conflicts with a worker chain');
      this.prune(now);
    }
    if (owner instanceof RuntimeDeviceClient) owner.send(channel, payload, transfer);
    else owner.postMessage({ t: 'device', channel, payload } satisfies HostWorkerMessage, transfer);
    if (key) {
      route.queuedRenders++;
      const count = (this.normal.get(key) ?? 0) + 1;
      this.normal.set(key, count);
      if (count > 1 && this.worker) route.ambiguousRecovery = true;
      this.sinkMonitor.start();
    }
  }

  private closeRoute(route: DeviceRoute, reason?: string): void {
    if (route.disposed) return;
    route.disposed = true;
    route.closeReason = reason;
    route.buffer.length = 0;
    route.uploads?.dispose();
    route.uploads = undefined;
    clearTimeout(route.reconnectTimer);
    const channel = route.channelId;
    this.routes.delete(channel);
    for (const key of this.normal.keys()) if (key.startsWith(channel + ':')) this.normal.delete(key);
    try { this.worker?.postMessage({ t: 'retire', channel } satisfies HostWorkerMessage); }
    catch (error) { console.warn('[wubl] worker retirement failed', error); }
    // A success may already be queued on the return port. Retire our callbacks synchronously.
    for (const [id, job] of this.chains) if (job.channels.includes(channel)) this.finishChain(id, { ms: [], error: 'channel closed' });
    try { (route.presentation.page ?? this.flows).close(channel); }
    catch (error) { console.warn('[wubl] device flow teardown failed', error); }
    this.sinkMonitor.stopWhenIdle();
    route.presentation.dispose();
    if (reason !== undefined) {
      try { route.closed?.(reason); }
      catch (error) { console.error('[wubl] close callback failed', error); }
    }
  }

  /** Close the host, including a guest still waiting for its authenticated port. */
  dispose(): void {
    if (this.runtimeFailure === 'device host disposed') return;
    window.removeEventListener('message', this.legacyMessage);
    this.runtimeFailure = 'device host disposed';
    this.finishWork(this.runtimeFailure);
    for (const route of [...this.routes.values()]) this.closeRoute(route, this.runtimeFailure);
    this.sinkMonitor.stop();
    const worker = this.worker;
    this.worker = null;
    if (worker && 'terminate' in worker) worker.terminate();
    else worker?.close();
    if (this.flows instanceof RuntimeDeviceClient) this.flows.dispose();
    this.bridge.destroy();
  }

  get runtimePlacement() { return this.bridge.runtimePlacement; }
  get sinkWorkerFailures() { return this.sinkWorkerFailureCount; }
  getRuntimeWorkerStats() { return this.bridge.getRuntimeWorkerStats?.() ?? Promise.resolve(null); }

  /** Feed monotonic wall-time milliseconds from the audio clock while the sink worker is enabled. */
  advanceSink(now: number): void {
    this.sinkMonitor.advance(now, this.chains.size > 0 || this.normal.size > 0);
  }

  /** A dedicated mixer command port: transferred and no longer usable on the caller's thread. */
  attachMixer(port: MessagePort, transfer = true): void {
    if (!this.worker) throw new Error('sink worker unavailable');
    this.worker.postMessage({t:'mixer',port,transfer}, [port]);
  }

  /** openMixer is a trusted synchronous lease operation. It must not re-enter
   * the host or mutate borrowed stage data before the private post. */
  sendChain(stages: readonly ChainStageRequest<DeviceHandle>[], block: ChainBlock, done: (reply: ChainReply) => void, openMixer?: () => number | undefined, onSlow?: (stage: number) => void): boolean {
    if (!this.worker || !validChainRequest(stages, block) || this.chains.size >= 2048) return false;
    const resolved = resolveStages(stages, handle => {
      const route = this.handles.get(handle);
      if (!route || route.reconnecting || route.disposed || this.routes.get(route.channelId) !== route) return null;
      if (route.presentation.page || route.identity.protocol === 'flow' && route.reports !== false) return null;
      const active = this.activeChannels.get(route.channelId) ?? 0;
      if (active >= 32 || route.queuedRenders + active >= WUBL_FLOW.capacity) return null;
      return { channel:route.channelId };
    });
    if (!resolved || !admitStageEvents(resolved, block, this.routes)) return false;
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
    this.chains.set(id, { done, onSlow, keys, channels, track: block.track, t0: block.t0, frames: block.frames, expires });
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
    this.flows.cancel(id, reply.error === 'chain timed out' ? 'expired' : 'cancelled');
    for (const key of row.keys) { this.inFlight.delete(key); if (reply.error) this.retired.set(key, Date.now() + 3000); }
    for (const channel of row.channels) {
      const count = this.activeChannels.get(channel);
      if (count && count > 1) this.activeChannels.set(channel, count - 1);
      else this.activeChannels.delete(channel);
    }
    if (reply.stage !== undefined && row.deliveryFailed) reply.deliveryFailed = true;
    try { row.done(reply); } catch (e) { console.error('[wubl] chain callback failed', e); }
    this.sinkMonitor.stopWhenIdle();
  }

  private prune(now: number) {
    if (!pruneDue(now, this.lastPrune)) return;
    this.lastPrune = now;
    for (const [k, until] of this.retired) if (until <= now) this.retired.delete(k);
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
    // Forwarding an ordinary request is not its completion or a heartbeat response.
    if (message.t === 'device') {
      if (this.flows === this.local && this.routes.has(message.channel)) this.local.sendFromHost(message.channel, message.payload);
      return;
    }
    if (message.t === 'callerTimed' || message.t === 'cancelOffline') {
      if (this.flows === this.local) this.local.control(message);
      return;
    }
    this.sinkMonitor.progress();
    if (message.t === 'pong') return;
    if (message.t === 'pull') return this.pullStage(message);
    if (message.t === 'done') this.finishChain(message.id, {
      ms: message.ms,
      ...(message.error ? {error:message.error} : {}),
      ...(message.stage === undefined ? {} : {stage:message.stage}),
      ...(message.pcm === undefined ? {} : {pcm:message.pcm}),
    });
    else this.handleSlowMessage(message);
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

  private pullStage({ channel, id, payload }: Extract<WorkerHostMessage, { t: 'pull' }>) {
    // A worker message already queued before cancellation cannot reserve new guest credit.
    const active = this.chains.get(id);
    if (!active || this.flows !== this.local) return;
    const block = record(payload);
    if (!active.channels.includes(channel) || block?.t0 !== active.t0 || block.frames !== active.frames) {
      this.workerFailed('invalid worker render request');
      return;
    }
    try { this.local.send(channel, payload, true, id); }
    catch (e) {
      // The worker still reports the stage and timings, but this pull never reached the guest.
      active.deliveryFailed = true;
      this.local.chainFailure?.(id, channel, e instanceof Error ? e.message : String(e));
    }
  }

  private finishWork(reason: string) {
    for (const pending of [...this.pending.values()]) pending.reject(new Error(reason));
    for (const id of [...this.chains.keys()]) this.finishChain(id, { ms: [], error: reason });
    this.normal.clear();
  }

  private runtimeLost(reason: string) {
    this.runtimeFailure = reason;
    // The owner of all flow handles is gone. There is no live registration to reopen.
    if (this.worker) this.stopWorker(this.worker);
    this.finishWork(reason);
    for (const route of [...this.routes.values()]) this.closeRoute(route, reason);
  }

  private stopWorker(worker: Worker | MessagePort) {
    this.sinkWorkerFailureCount++;
    this.sinkMonitor.stop();
    this.worker = null;
    if ('terminate' in worker) worker.terminate(); else worker.close();
  }

  private workerFailed(reason: string) {
    if (!this.worker) return;
    this.stopWorker(this.worker);
    // A lost cancellation must precede any pulls posted by a reconnect callback.
    if (this.offlineEpoch) {
      try { this.flows.control({ t: 'cancelOffline', epoch: this.offlineEpoch }); }
      catch { return this.runtimeLost('device render control unavailable'); }
    }
    recoverRoutes(reason, {
      routes: [...this.routes.values()].filter(route => !route.presentation.page),
      normalKeys: this.normal.keys(),
      finishWork: () => this.finishWork(reason),
      reopen: channel => {
        if (this.routes.get(channel)?.uploads?.pending) throw new Error('processor cannot resume during sample transfer');
        this.flows.reopen(channel);
      },
      dispose: (route, detail) => this.closeRoute(route, detail),
    });
  }
}

export interface ChainReply {
  ms: (number | null)[];
  pcm?: Float32Array;
  error?: string;
  stage?: number;
  /** The host could not deliver this stage's request. The processor did not reject it. */
  deliveryFailed?: true;
}
