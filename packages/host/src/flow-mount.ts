import { mountIframe } from '@sandwichfarm/flow/iframe';
import { mountWasm } from '@sandwichfarm/flow/wasm';
import { AUDIO_PROFILE, checkHello } from '@wubl/protocol';
import type { DeviceTransport } from './device-flow.ts';
import { record } from './device-payload.ts';
import type { DeviceMountOptions, Presentation, PresentationEvents } from './device-registration.ts';
import { prepareFlowSurface } from './flow-surface.ts';
import { compiledTempo, framePolicy } from './flow-placement.ts';

interface Launch {
  instanceId: string;
  windowId: string;
  generation: number;
  container: HTMLElement;
  source: string | Uint8Array;
  hash: string;
  options: DeviceMountOptions;
  transport: DeviceTransport;
  page?: DeviceTransport;
  events: PresentationEvents;
}

function compiledSurface({ container, options, events, instanceId }: Launch) {
  let view: ReturnType<typeof prepareFlowSurface> | undefined;
  return {
    get surface() { return view?.element; },
    present(payload: unknown): boolean {
      if (view) {
        if (record(payload)?.type === 'ready') view.start();
        return view.receive(payload);
      }
      if (record(payload)?.type !== 'hello' || options.callerTimed) return false;
      const hello = checkHello(payload);
      if (typeof hello === 'string') throw new Error(hello);
      if (hello.surface) {
        view = prepareFlowSurface({
          container, title: options.title, size: hello.surface, params: hello.params,
          send: events.send,
          param: (id, value) => events.report({ type: 'param', id, value }),
        });
        view.element.dataset.instance = instanceId;
      }
      return false;
    },
    dispose() { view?.dispose(); },
  };
}

/** The application pin comes only from the compiled registry, separately from the verified digest. */
export async function prepareFlow(request: Launch): Promise<Presentation> {
  const { source, hash, options, events, container, instanceId, page, generation, windowId } = request;
  const transport = page ?? request.transport;
  const legacy = options.protocol !== 'flow';
  const { applicationPin, timeoutMs, title, rate = 48000 } = options;
  const common = { digest: hash, applicationPin, timeoutMs, signal: events.signal, onRevoked: events.revoked };
  const { dispatch, processor, native } = typeof source === 'string' ? framePolicy(hash, options) : { native: true };
  const scalarTempo = typeof source === 'string' ? !!(dispatch || processor) : compiledTempo(hash, applicationPin);
  const binding = await launch();
  async function launch() {
    if (typeof source !== 'string') return mountWasm({ ...common, bytes: source });
    if (!legacy) return mountIframe({ ...common, container, title, html: source, dispatch, processor });
    const { prepareLegacy } = await import('./legacy-mount.ts');
    return prepareLegacy({ source, hash, container, options, events });
  }
  const frame = 'frame' in binding ? binding.frame : undefined;
  const description = 'description' in binding ? binding.description : undefined;
  if (description && description.profile !== AUDIO_PROFILE) {
    binding.dispose();
    throw new Error('incompatible processor profile');
  }
  if (frame) {
    frame.dataset.instance = instanceId;
    if (options.callerTimed) frame.hidden = true;
    if (options.interactive && applicationPin) frame.dataset.interactive = 'true';
  }
  const renderer = frame ? undefined : compiledSurface(request);
  const channel = 'flow-' + generation;
  let attached = false;
  return {
    protocol: legacy ? 'napplet' : 'flow', projection: frame ? 'iframe' : 'wasm', frame,
    processingWorkerHash: processor?.digest, page,
    get surface() { return frame ?? renderer?.surface; },
    present: renderer?.present,
    start() {
      const port = transport.remote && 'frame' in binding ? binding.forward?.() : binding.port;
      if (!port) throw new Error('missing supervised host endpoint');
      transport.bindFlow({ windowId, channel, generation, rate, description, port, native, scalarTempo,
        legacy, display: !legacy && !!frame && applicationPin === undefined });
      attached = true;
    },
    dispose(pending) {
      try { if (pending && attached) transport.close(channel); }
      finally { renderer?.dispose(); binding.dispose(); }
    },
  };
}
