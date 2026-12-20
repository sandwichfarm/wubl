export interface ReconnectOptions<Route, Sink> {
  deadlineMs: number;
  findTarget(route: Route, deadline: number): Promise<string>;
  reserveSink(): Sink;
  openChannel(route: Route, sink: Sink, target: string, deadline: number): Promise<string>;
  isCurrent(route: Route): boolean;
  releaseSink(sink: Sink): void;
  closeStaleChannel(sink: Sink, channelId: string): void;
  attach(route: Route, sink: Sink, channelId: string): void;
  failed(route: Route, error: unknown): void;
}

export interface RecoveringRoute<Sink> {
  sink: Sink;
  channelId: string;
  readonly windowId: string;
  readonly title: string;
  reconnecting: boolean;
  reconnectGeneration: number;
  disposed: boolean;
  reconnectingCallback?: (reason: string, pendingRenders: readonly number[]) => void;
  reconnectedCallback?: () => void;
  closed?: (reason: string) => void;
}

export interface SyntheticSink {
  readonly windowId: string;
  readonly frame: HTMLIFrameElement;
}

export interface SinkRecoveryOptions<Route extends RecoveringRoute<Sink>, Sink extends SyntheticSink> {
  routes(): Route[];
  normalKeys(): Iterable<string>;
  takeSinks(): Sink[];
  finishChains(reason: string): void;
  rejectPending(reason: string): void;
  clearRoutes(): void;
  closeSink(sink: Sink): boolean;
  reserveSink(): Sink;
  findTarget(route: Route, deadline: number): Promise<string>;
  openChannel(route: Route, sink: Sink, target: string, deadline: number): Promise<string>;
  releaseSink(sink: Sink): void;
  closeStaleChannel(sink: Sink, channelId: string): void;
  attach(route: Route, sink: Sink, channelId: string): void;
  dispose(route: Route, reason: string): void;
}

/** Orchestrates opt-in in-place route recovery before ordinary route teardown. */
export class SinkRecovery<Route extends RecoveringRoute<Sink>, Sink extends SyntheticSink> {
  constructor(private readonly options: SinkRecoveryOptions<Route, Sink>) {}

  fail(reason: string): void {
    const routes = this.options.routes();
    const recovering = new Map<Route, number>();
    const normal = [...this.options.normalKeys()];
    for (const route of routes) {
      if (!route.reconnectingCallback || !route.reconnectedCallback || route.disposed) continue;
      route.reconnecting = true;
      const generation = ++route.reconnectGeneration;
      const prefix = `${route.channelId}:`;
      const pendingRenders = [...new Set(normal.filter(key => key.startsWith(prefix))
        .map(key => key.slice(prefix.length)).filter(isCanonicalFrameTime).map(Number))].sort((a, b) => a - b);
      try {
        route.reconnectingCallback(reason, pendingRenders);
        recovering.set(route, generation);
      } catch (error) {
        route.reconnecting = false;
        console.error('[wubl] reconnect-start callback failed', error);
      }
    }
    this.options.finishChains(reason);
    this.options.rejectPending(reason);
    const sinkEndpointsClosed = this.options.takeSinks().map(sink => this.options.closeSink(sink)).every(Boolean);
    this.options.clearRoutes();
    for (const route of routes) {
      const generation = recovering.get(route);
      if (generation !== undefined && sinkEndpointsClosed && !route.disposed) this.reconnect(route, generation);
      else this.options.dispose(route, reason);
    }
  }

  private reconnect(route: Route, generation: number): void {
    void reconnectRoute(route, {
      deadlineMs: 2000,
      findTarget: this.options.findTarget,
      reserveSink: this.options.reserveSink,
      openChannel: this.options.openChannel,
      isCurrent: current => current.reconnecting && !current.disposed && current.reconnectGeneration === generation,
      releaseSink: this.options.releaseSink,
      closeStaleChannel: this.options.closeStaleChannel,
      attach: this.options.attach,
      failed: (current, error) => {
        if (!current.reconnecting || current.disposed || current.reconnectGeneration !== generation) return;
        const detail = error instanceof Error ? error.message : String(error);
        this.options.dispose(current, `sink worker recovery failed: ${detail}`);
      },
    });
  }
}

/** Re-open a route only while its original host-side reconnect generation is live. */
export async function reconnectRoute<Route, Sink>(route: Route, options: ReconnectOptions<Route, Sink>): Promise<void> {
  const deadline = performance.now() + options.deadlineMs;
  let sink: Sink | undefined;
  let channelId: string | undefined;
  try {
    const target = await options.findTarget(route, deadline);
    if (!options.isCurrent(route)) return;
    sink = options.reserveSink();
    channelId = await options.openChannel(route, sink, target, deadline);
    if (!options.isCurrent(route)) {
      try { options.closeStaleChannel(sink, channelId); }
      finally { options.releaseSink(sink); }
      return;
    }
    options.attach(route, sink, channelId);
  } catch (error) {
    if (sink && channelId === undefined) options.releaseSink(sink);
    if (options.isCurrent(route)) options.failed(route, error);
  }
}

function isCanonicalFrameTime(value: string): boolean {
  return value.length > 0 && Number.isSafeInteger(Number(value)) && String(Number(value)) === value;
}
