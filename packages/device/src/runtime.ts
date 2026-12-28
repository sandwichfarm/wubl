import { flowPayload, type DeviceToShell } from '@wubl/protocol';
import { connectToDeviceFlow, isRenderPull, type FlowHandle, type FlowPull } from '@wubl/sdk';
import { createDeviceCore, type DeviceDefinition } from './core.ts';
import { mountSurface, type RunOptions, type SurfaceApi } from './surface.ts';

export type { RunOptions, SurfaceApi } from './surface.ts';

function deviceSession(def: DeviceDefinition, opts: RunOptions): SurfaceApi {
  let active: FlowHandle | undefined;
  let rendering: FlowPull | undefined;

  function send(message: Readonly<DeviceToShell>): void {
    if (!active) return;
    if (message.type !== 'block') {
      const value = message.type === 'hello' ? { ...message, transport: 'flow' } : message;
      active.signal(flowPayload(value));
      return;
    }
    const pull = rendering;
    if (!pull || pull.start !== message.t0 || pull.length !== message.frames) return;
    // The core's owned mode allocates an exclusive f32 backing store for each
    // block. String-encoded blocks never transfer the encoder's scratch space.
    const { pcm } = message;
    const options = typeof pcm !== 'string' && pcm.buffer instanceof ArrayBuffer ? { transfer: [pcm.buffer] } : undefined;
    if (active.reply(pull.id, message, options)) rendering = undefined;
  }

  const core = createDeviceCore(def, send, () => performance.now());
  function state(id: string, value: unknown): void {
    send({ type: 'state', id, state: value });
  }

  function onFlow(flow: FlowHandle): void {
    if (active) { flow.close(); return; }
    active = flow;
    flow.onClosed(() => { active = undefined; rendering = undefined; });
    flow.onCancel(({ pullId }) => { if (rendering?.id === pullId) rendering = undefined; });
    flow.onSignal((value) => {
      if (!value || typeof value !== 'object' || !('type' in value) || value.type === 'render') return;
      if (value.type === 'capture' && opts.capture && typeof value.id === 'string' && value.id) {
        state(value.id, opts.capture());
      } else core.handle(value);
    });
    flow.onPull((pull) => {
      if (!isRenderPull(pull)) { flow.fail(pull.id, 'Invalid render interval'); return; }
      rendering = pull;
      core.handle(pull.payload);
      if (rendering) {
        rendering = undefined;
        flow.fail(pull.id, 'Device returned no block');
      }
    });
    if (!opts.prepare) core.start();
    else void opts.prepare.then(
      () => { if (active === flow) core.start(); },
      () => { if (active === flow) send({ type: 'fault', message: 'Device initialization failed' }); },
    );
  }

  connectToDeviceFlow({ module: { name: def.name, role: def.role }, timeoutMs: opts.shellTimeoutMs, onFlow });
  return {
    view: core.view,
    setParam: core.setParam,
    gesture: (value) => state('gesture', value),
    saveState: (value) => state('surface', value),
  };
}

/** Run a module in the first wubl device flow opened by its NIP-5D host. */
export function runDevice(def: DeviceDefinition, opts: RunOptions = {}): void {
  mountSurface(def, opts, deviceSession(def, opts));
}
