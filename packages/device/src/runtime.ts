import { flowPayload, type DeviceToShell } from '@wubl/protocol';
import { connectToDeviceFlow, isRenderPull, type FlowHandle, type FlowPull } from '@wubl/sdk';
import { createDeviceCore, type DeviceDefinition, type DeviceView } from './core.ts';

export interface SurfaceApi {
  /** Current parameter values and note activity, read every frame. */
  view(): DeviceView;
  /** Change a parameter from the surface (the shell schedules it, then the device hears it). */
  setParam(id: string, value: number): void;
  /** Persist non-parameter edits (such as personal presets) with this module. */
  saveState(state: string): void;
  /** Report a live edit separately from persistent patch state. */
  gesture(value: unknown): void;
}

export interface RunOptions {
  prepare?: Promise<unknown>;
  capture?(): unknown;
  /** Draw the device's own surface. Called once with a root element sized to `definition.surface`. */
  surface?(root: HTMLElement, api: SurfaceApi): void;
  /** Time before showing the "this is a wubl module" notice (default 4000 ms). */
  shellTimeoutMs?: number;
}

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
  const api = deviceSession(def, opts);
  // A module frame is part of the instrument. A surface draws its own menus.
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('dragstart', (e) => e.preventDefault());
  if (def.surface && opts.surface) {
    document.documentElement.style.cssText = 'margin:0;background:#050507;overflow:hidden;user-select:none;-webkit-user-select:none';
    document.body.style.cssText = 'margin:0';
    const root = document.createElement('div');
    root.style.cssText = `width:${def.surface.w}px;height:${def.surface.h}px;position:relative;overflow:hidden`;
    document.body.append(root);
    opts.surface(root, api);
  }
}
