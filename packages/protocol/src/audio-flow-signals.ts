import { checkHello, major, PROTOCOL_VERSION } from './index.ts';
import type { Block, Configure, DeviceToShell, Hello, Render, SampleLoad, ShellToDevice } from './index.ts';
import { flowPayload } from './flow.ts';
import { checkStateLength, restoreSignal, stateText, surfaceSignal, type Signal } from './audio-flow-state.ts';
import { AUDIO_PROFILE } from './audio-flow.ts';
import { identifier, integer, parameter, parameterChanges, record, requireAudio } from './audio-flow-fields.ts';
import { MAX_RENDER_FRAMES } from './audio-flow-pcm.ts';
import { deviceReport, reportSignal } from './audio-flow-reports.ts';
import { isFlowSurfaceOutput, motionInput, isSurfaceEvent } from './audio-flow-surface.ts';
import type { FlowSurfaceInput, FlowSurfaceOutput, FlowMotionInput, FlowMotionRequest } from './audio-flow-surface.ts';

export interface FlowFullscreenInput { type: 'fullscreen'; available: boolean; active: boolean }
export interface FlowFullscreenRequest { type: 'fullscreen'; enabled: boolean }
/** One device edit, such as selecting a preset, can update the entire patch. */
export interface FlowParamBatch { type: 'param.batch'; changes: { id: string; value: number }[] }
type DeviceSignal = Exclude<DeviceToShell, Block> | FlowSurfaceOutput | FlowMotionRequest | FlowFullscreenRequest | FlowParamBatch;
type Control = Exclude<ShellToDevice, Render | SampleLoad> | FlowSurfaceInput | FlowMotionInput | FlowFullscreenInput;

export function isFlowParamBatch(value: unknown): value is FlowParamBatch {
  return record(value) && value.type === 'param.batch' && parameterChanges(value.changes, 256);
}

function configuration(m: Record<string, unknown>): Configure {
  const { sampleRate, blockFrames, protocol } = m;
  requireAudio(typeof protocol === 'string' && major(protocol) === major(PROTOCOL_VERSION), 'protocol');
  requireAudio(integer(sampleRate, 8000, 768000) && integer(blockFrames, 1, MAX_RENDER_FRAMES), 'configuration');
  requireAudio(m.channels === 2 && m.encoding === 'f32', 'stereo configuration');
  return { type: 'configure', protocol, sampleRate, blockFrames, channels: 2, encoding: 'f32' };
}

export function shellControl(message: unknown, data?: Uint8Array): Control {
  requireAudio(record(message), 'shell signal');
  if (message.type === 'state.set' && message.format !== undefined) {
    requireAudio(record(message.state) && !Object.hasOwn(message.state, 'device'), 'state patch');
    return { type: 'state.set', state: { ...message.state, device: stateText(message, data) } };
  }
  requireAudio(!data?.byteLength, 'extra bytes');
  switch (message.type) {
    case 'configure': return configuration(message);
    case 'capture':
    case 'state.get':
    case 'sample.drop':
      requireAudio(identifier(message.id), 'control id');
      return { type: message.type, id: message.id };
    case 'state.set':
      requireAudio(message.state !== undefined && message.units === undefined, 'state');
      if (record(message.state)) checkStateLength(message.state.device);
      return { type: 'state.set', state: message.state };
    case 'surface':
      requireAudio(isSurfaceEvent(message.event), 'surface event');
      return { type: 'surface', event: message.event };
    case 'motion': return motionInput(message);
    case 'fullscreen':
      requireAudio(typeof message.active === 'boolean' && typeof message.available === 'boolean', 'fullscreen status');
      return { type: 'fullscreen', active: message.active, available: message.available };
    default: throw new TypeError('Unexpected wubl audio shell signal');
  }
}

export function encodeShellSignal(message: unknown): unknown {
  return flowPayload(shellControl(message));
}

export function encodeShellControl(message: unknown): Signal {
  const control = shellControl(message);
  return control.type === 'state.set' ? restoreSignal(control) : { meta: flowPayload(control) };
}

function introduction(message: Record<string, unknown>): Hello {
  requireAudio(message.profile === undefined || message.profile === AUDIO_PROFILE, 'profile');
  requireAudio(message.transport === 'flow', 'transport');
  requireAudio(message.offlineSpans === undefined || message.offlineSpans === true, 'offline capability');
  const hello = checkHello(message);
  if (typeof hello === 'string') throw new TypeError(hello);
  requireAudio(hello.encodings.length === 1 && hello.encodings[0] === 'f32', 'encoding');
  requireAudio(!hello.offlineSpans || !(hello.samples || hello.sidechain || hello.reports), 'offline capabilities');
  if (hello.surface) {
    requireAudio(integer(hello.surface.w, 1, 2048) && integer(hello.surface.h, 1, 2048), 'surface size');
  }
  return hello;
}

/** Decode both a full Ready description and subsequent profile signals. */
export function decodeDeviceSignal(meta: unknown, data?: Uint8Array): DeviceSignal {
  requireAudio(record(meta), 'device signal');
  if (meta.type === 'report') return deviceReport(meta, data);
  if (meta.type === 'state' && meta.format !== undefined) {
    requireAudio(meta.id === 'surface' && !Object.hasOwn(meta, 'state'), 'surface state');
    return { type: 'state', id: 'surface', state: stateText(meta, data) };
  }
  requireAudio(!data?.byteLength, 'device signal');
  switch (meta.type) {
    case 'hello': return introduction(meta);
    case 'ready': return { type: 'ready' };
    case 'param':
      requireAudio(parameter(meta), 'parameter');
      return { type: 'param', id: meta.id, value: meta.value };
    case 'param.batch':
      requireAudio(isFlowParamBatch(meta), 'parameter batch');
      return { type: 'param.batch', changes: meta.changes.map(({ id, value }) => ({ id, value })) };
    case 'state':
      requireAudio(identifier(meta.id) && meta.state !== undefined && meta.units === undefined, 'state');
      if (meta.id === 'surface') checkStateLength(meta.state);
      return { type: 'state', id: meta.id, state: meta.state };
    case 'fault':
      requireAudio(typeof meta.message === 'string' && meta.message.length > 0, 'fault');
      return { type: 'fault', message: meta.message };
    case 'surface':
      requireAudio(isFlowSurfaceOutput(meta), 'surface update');
      return meta;
    case 'motion':
      requireAudio(typeof meta.enabled === 'boolean', 'motion request');
      return { type: 'motion', enabled: meta.enabled };
    case 'fullscreen':
      requireAudio(typeof meta.enabled === 'boolean', 'fullscreen request');
      return { type: 'fullscreen', enabled: meta.enabled };
    default: throw new TypeError('Unexpected wubl audio device signal');
  }
}

export function encodeDeviceSignal(message: DeviceSignal): Signal {
  const signal = decodeDeviceSignal(message);
  if (signal.type === 'state' && signal.id === 'surface' && typeof signal.state === 'string') return surfaceSignal(signal.state);
  return signal.type === 'report' ? reportSignal(signal) : { meta: flowPayload(signal) };
}
