import { mountIframe } from '@sandwichfarm/flow/iframe';
import { mountWasm } from '@sandwichfarm/flow/wasm';
import { AUDIO_PROFILE, checkHello } from '@wubl/protocol';
import type { DeviceTransport } from './device-flow.ts';
import { record } from './device-payload.ts';
import type { DeviceMountOptions, Presentation, PresentationEvents } from './device-registration.ts';
import { prepareFlowSurface } from './flow-surface.ts';

interface Launch {
  instanceId: string;
  windowId: string;
  generation: number;
  container: HTMLElement;
  source: string | Uint8Array;
  hash: string;
  options: DeviceMountOptions;
  transport: DeviceTransport;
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
  const { source, hash, options, events, container, instanceId, transport, generation, windowId } = request;
  const { applicationPin, timeoutMs, title, rate = 48000 } = options;
  const common = { digest: hash, applicationPin, timeoutMs, signal: events.signal, onRevoked: events.revoked };
  const binding = typeof source === 'string'
    ? await mountIframe({ ...common, container, title, html: source })
    : await mountWasm({ ...common, bytes: source });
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
    protocol: 'flow', projection: frame ? 'iframe' : 'wasm', frame,
    get surface() { return frame ?? renderer?.surface; },
    present: renderer?.present,
    start() {
      transport.bindFlow({ windowId, channel, generation, rate, description, port: binding.port });
      attached = true;
    },
    dispose(pending) {
      try { if (pending && attached) transport.close(channel); }
      finally { renderer?.dispose(); binding.dispose(); }
    },
  };
}
