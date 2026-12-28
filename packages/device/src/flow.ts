import type { FlowAPI } from '@sandwichfarm/flow/types';
import {
  AUDIO_PROFILE, decodeAudioWork, decodeNativeAudioWork, encodeDeviceSignal, ShellSignalReceiver, SurfaceStateSender, writeAudioResult,
  type Block, type DeviceToShell, type FlowParamBatch, type FlowMotionInput, type FlowMotionRequest, type FlowFullscreenInput, type FlowFullscreenRequest,
} from '@wubl/protocol';
import { createDeviceCore, type DeviceDefinition } from './core.ts';
import { mountSurface, type RunOptions as SurfaceOptions, type SurfaceApi } from './surface.ts';

export { formatParam, paramFromUnit, unitFromParam, type FlowMotionInput, type FlowFullscreenInput, type ParamSpec } from '@wubl/protocol';
export type { SurfaceApi } from './surface.ts';

export interface RunOptions extends Omit<SurfaceOptions, 'shellTimeoutMs'> {
  /** Studio alone can authorize and timestamp a sensor reading. */
  motion?(input: FlowMotionInput): void;
  fullscreen?(input: FlowFullscreenInput): void;
}

/** Application-pinned HTML has a single binding. A different shell leaves it inactive. */
export function runDevice(def: DeviceDefinition, opts: RunOptions = {}): void {
  const surface = register(def, opts);
  if (surface) mountSurface(def, opts, surface);
}

/** Entry for an independently reviewed worker asset. Studio draws the same controls. */
export function runProcessor(def: DeviceDefinition): void {
  if (def.role !== 'effect' || def.surface) throw new Error('Processor requires a host-controlled effect');
  if (!register(def, {})) throw new Error('Missing processor binding');
}

function register(def: DeviceDefinition, opts: RunOptions): SurfaceApi | undefined {
  const { flow } = globalThis as { flow?: FlowAPI };
  if (!flow) return;
  if (def.encodings && !def.encodings.includes('f32')) throw new Error('FLOW requires stereo f32');
  return deviceSession(flow, def, opts);
}

function deviceSession(flow: FlowAPI, def: DeviceDefinition, opts: RunOptions): SurfaceApi {
  let active = false;
  let closed = false;
  let rate = 0;
  let carrier: 'native' | undefined;
  let result: Block | undefined;
  const incoming = new ShellSignalReceiver((meta, data) => flow.signal(meta, data));
  const saves = new SurfaceStateSender((meta, data) => flow.signal(meta, data));
  const prepared = opts.prepare?.then(() => true, () => false);

  function send(message: DeviceToShell | FlowParamBatch | FlowMotionRequest | FlowFullscreenRequest) {
    if (!active) return;
    if (message.type === 'block') {
      result = message;
      return;
    }
    const value = message.type === 'hello' ? { ...message, transport: 'flow' as const } : message;
    const { meta, data } = encodeDeviceSignal(value);
    if (!flow.signal(meta, data)) throw new Error('FLOW refused a device signal');
  }

  const core = createDeviceCore({ ...def, encodings: ['f32'] }, send, () => performance.now());
  const state = (id: string, value: unknown) => send({ type: 'state', id, state: value });
  function start(ok: boolean) {
    if (closed) return;
    active = true;
    if (ok) core.start();
    else {
      send({ type: 'fault', message: 'Device initialization failed' });
      active = false;
    }
  }

  flow.define({ profile: AUDIO_PROFILE, name: def.name, role: def.role }, {
    open(offer) {
      rate = offer.rate;
      carrier = offer.carrier;
      if (prepared) void prepared.then(start);
      else start(true);
    },
    signal(meta, data) {
      if (!active) throw new Error('Device has not started');
      if (saves.accept(meta, data)) return;
      const message = incoming.receive(meta, data);
      if (!message) return;
      if (message.type === 'configure' && message.sampleRate !== rate) throw new Error('Device sample rate mismatch');
      if (message.type === 'capture' && opts.capture) state(message.id, opts.capture());
      else if (message.type === 'motion') opts.motion?.(message);
      else if (message.type === 'fullscreen') opts.fullscreen?.(message);
      else core.handle(message);
    },
    process(block) {
      if (!active || block.carrier !== carrier) throw new Error('Inactive or inconsistent device binding');
      if (carrier === 'native') return core.renderInto(decodeNativeAudioWork(block));
      core.handle(decodeAudioWork(block));
      if (!result) throw new Error('Device returned no block');
      const rendered = result;
      result = undefined;
      return writeAudioResult(block, rendered);
    },
    close() {
      active = false;
      closed = true;
      saves.clear();
      core.dispose();
    },
  });
  return {
    view: core.view,
    setParam: core.setParam,
    setParams: (changes) => send({ type: 'param.batch', changes }),
    gesture: (value) => state('gesture', value),
    saveState(value) { if (active) saves.save(value); },
    motion: (enabled) => send({ type: 'motion', enabled }),
    fullscreen: (enabled) => send({ type: 'fullscreen', enabled }),
  };
}
