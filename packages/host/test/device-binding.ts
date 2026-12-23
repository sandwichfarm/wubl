import { afterEach, beforeEach, vi } from 'vitest';
import type { FlowInboundMessage, FlowService, FlowTarget, FlowValue } from '@kehto/runtime';
import type { createRuntimeDeviceFlows } from '../src/runtime-device-flows.ts';

type Pull = Extract<FlowInboundMessage, { type: 'flow.pull' }>;
type Environment = { capabilities: { domains: readonly string[] } };
type Adapter = {
  services: { flow: FlowService };
  capabilities: { resolveEnvironment(): Environment['capabilities'] };
  onNappletBound(windowId: string, environment: Environment): void;
};
type Options = { experimental?: { runtimeWorker?: { createWorker(): unknown } } };

/** A real transfer-capable MessagePort per registered frame. Kehto owns the FLOW state machine. */
class Processor {
  private pair = new MessageChannel();
  flowId = '';
  readonly messages: FlowInboundMessage[] = [];
  readonly pulls: Pull[] = [];
  onPull?: (pull: Pull) => void;

  constructor(readonly windowId: string, readonly service: FlowService) {
    this.pair.port1.onmessage = ({ data }) => service.handleMessage(windowId, data, vi.fn());
    this.pair.port2.onmessage = ({ data }: MessageEvent<FlowInboundMessage>) => {
      this.messages.push(data);
      if (data.type === 'flow.pull') {
        this.pulls.push(data);
        this.onPull?.(data);
      }
    };
  }

  readonly target: FlowTarget = {
    supportsTransfer: true,
    isCurrent: () => !this.revoked,
    isAllowed: () => !this.revoked,
    post: (message, transfer) => {
      if (message.type === 'flow.opened') this.flowId = message.flowId;
      this.pair.port1.postMessage(message, [...transfer ?? []]);
    },
  };
  revoked = false;
  post(value: unknown) { this.pair.port2.postMessage(value); }
  signal(payload: FlowValue) { this.post({ type: 'flow.signal', flowId: this.flowId, payload }); }
  reply(pull: Pull, pcm: Float32Array | string, ms?: number) {
    this.post({ type: 'flow.pull.result', flowId: pull.flowId, id: pull.id,
      payload: { type: 'block', t0: pull.start, frames: pull.length, pcm, ...(ms === undefined ? {} : { ms }) } });
  }
  dispose() {
    this.revoked = true;
    this.pair.port1.close();
    this.pair.port2.close();
  }
}

export const peers: Processor[] = [];
export const frames = new Set<object>();
const releases = new Set<FlowService>();
export const fixture = {
  register: vi.fn(), revoke: vi.fn(), unobserve: vi.fn(), remove: vi.fn(), destroy: vi.fn(),
  attach: vi.fn<(target: string, name: string, port: MessagePort) => void>(),
  frameWindow: vi.fn<() => object | null>(() => ({})),
  load: vi.fn<(start: () => void) => void>(start => start()),
  native: undefined as ReturnType<typeof createRuntimeDeviceFlows> | undefined,
  worker: false,
};

function attach(service: FlowService) {
  service.onRegistered!({
    hasCapability: () => false, sendToEligibleNapplet: () => false, resolveDTag: () => undefined,
    listWindowIds: () => peers.map(p => p.windowId),
    bindFlowTarget: id => peers.find(p => p.service === service && p.windowId === id && !p.revoked)?.target ?? null,
  });
  releases.add(service);
}

function bridge(adapter: Adapter, options?: Options) {
  const worker = fixture.worker && !!options?.experimental;
  const native = worker && options?.experimental?.runtimeWorker ? fixture.native : undefined;
  const service = native?.service ?? adapter.services.flow;
  attach(service);
  return {
    handleMessage: vi.fn(), attachMediaPort: fixture.attach,
    runtimePlacement: worker ? 'worker' : 'main',
    destroy() { fixture.destroy(); service.onUnregistered!(); releases.delete(service); },
    revokeNapplet(id: string) {
      fixture.revoke(id);
      service.onWindowDestroyed!(id);
      for (const p of peers) if (p.windowId === id && p.service === service) p.revoked = true;
    },
    observeFrame(frame: object, windowId: string) {
      const environment = { capabilities: adapter.capabilities.resolveEnvironment() };
      Object.defineProperty(frame, 'srcdoc', { set() {
        peers.push(new Processor(windowId, service));
        fixture.load(() => {
          adapter.onNappletBound(windowId, environment);
          native?.bound(windowId, environment);
        });
      } });
      return fixture.unobserve;
    },
  };
}

export const createBridge = vi.fn(bridge);
vi.mock('@kehto/shell', async () => ({
  createFlowService: (await import('@kehto/runtime')).createFlowService,
  createShellBridge: (...args: Parameters<typeof bridge>) => createBridge(...args),
  originRegistry: { register: (...args: unknown[]) => fixture.register(...args), setEnvironment: vi.fn() },
  resolveShellEnvironment: (adapter: Adapter) => ({ capabilities: adapter.capabilities.resolveEnvironment() }),
}));
vi.mock('../src/guest-document.ts', () => ({ prepareGuestDocument: (html: string) => html }));

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', {
    createElement(tag: string) {
      if (tag !== 'iframe') return { append: (frame: object) => frames.add(frame) };
      return { sandbox: {}, dataset: {}, contentWindow: fixture.frameWindow(), setAttribute: vi.fn(),
        remove() { frames.delete(this); fixture.remove(); } };
    },
  });
});

afterEach(() => {
  for (const service of releases) service.onUnregistered!();
  releases.clear();
  for (const p of peers.splice(0)) p.dispose();
  frames.clear();
  fixture.native = undefined;
  fixture.worker = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
