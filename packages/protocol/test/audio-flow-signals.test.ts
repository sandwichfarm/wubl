import { expect, it } from 'vitest';
import { decodeValue, encodeValue } from '@sandwichfarm/flow/cbor';
import {
  AUDIO_PROFILE, decodeDeviceSignal, encodeDeviceSignal, encodeShellSignal, encodeAudioWork, ShellSignalReceiver,
  type Hello, type DeviceToShell, type Block,
} from '../src/index.ts';

const hello: Hello = {
  type: 'hello', protocol: '0.6.0', transport: 'flow', name: 'Gain', role: 'effect',
  params: [{ id: 'gain', name: 'Gain', min: 0, max: 2, default: 1, unit: undefined }],
  pages: [{ name: 'Main', params: ['gain'] }], encodings: ['f32'], surface: { w: 320, h: 120 },
};
const config = { type: 'configure', protocol: '0.6.0', channels: 2, sampleRate: 48000, blockFrames: 512, encoding: 'f32' };

function reply(message: Exclude<DeviceToShell, Block>) {
  const { meta, data } = encodeDeviceSignal(message);
  return decodeDeviceSignal(decodeValue(encodeValue(meta)), data);
}

function control(value: unknown) {
  const receive = new ShellSignalReceiver(() => false);
  return receive.receive(decodeValue(encodeValue(encodeShellSignal(value))));
}

it('accepts a full Ready description or an explicit hello and preserves declared capabilities', () => {
  expect(AUDIO_PROFILE).toBe('wubl.audio/1');
  expect(decodeDeviceSignal({ profile: AUDIO_PROFILE, ...hello })).toMatchObject(hello);
  expect(reply(hello)).not.toHaveProperty('params.0.unit');
  const instrument = {
    ...hello, role: 'instrument' as const, samples: true as const, sidechain: true as const, reports: true as const,
    latency: 23, presets: [{ name: 'SOFT', values: { gain: 0.6 } }],
    noteFx: [{ id: 'accent', name: 'ACC', min: 0, max: 1, default: 0 }],
  };
  expect(reply(instrument)).toEqual(instrument);
  expect(reply({ ...hello, offlineSpans: true })).toHaveProperty('offlineSpans', true);
  expect(reply({ type: 'ready' })).toStrictEqual({ type: 'ready' });
});

it('refuses incompatible profiles, ambiguous precision and unsafe capabilities before configuration', () => {
  for (const patch of [
    { profile: 'wubl.device' }, { transport: 'legacy' }, { transport: undefined }, { encodings: ['i16b64'] },
    { encodings: ['f32', 'i16b64'] }, { protocol: '1.0.0' }, { name: '' }, { offlineSpans: false },
    { offlineSpans: true, reports: true }, { offlineSpans: true, samples: true }, { offlineSpans: true, sidechain: true },
    { pages: [{ name: 'Main', params: ['bad'] }] }, { surface: { w: 2049, h: 10 } },
  ]) expect(() => decodeDeviceSignal({ ...hello, ...patch })).toThrow(TypeError);
});

it('accepts only a supported exact-rate Float32 stereo setup', () => {
  for (const sampleRate of [8000, 44100, 48000, 88200, 96000, 192000, 768000]) {
    const message = { ...config, sampleRate };
    expect(control(message)).toEqual(message);
  }
  for (const patch of [
    { channels: 1 }, { encoding: 'i16b64' }, { sampleRate: 7999 }, { sampleRate: 768001 },
    { sampleRate: 44100.5 }, { blockFrames: 0 }, { blockFrames: 8193 }, { protocol: '1.0.0' },
  ]) expect(() => encodeShellSignal({ ...config, ...patch })).toThrow(TypeError);
});

it('checks input, sidechain, sample and offline grants against the accepted introduction', () => {
  const instrument = { ...hello, role: 'instrument' as const };
  const render = { type: 'render', t0: 0, frames: 1024, bpm: 120, playing: true, events: [] };
  const input = new Float32Array(2048);
  const span = { ...render, offline: true, offlineBlockFrames: 512 };
  const zone = { t: 0, kind: 'zone', note: 50, sample: 'kick', start: 5, frames: 10, semis: -1.25, gain: 0.875 };
  expect(() => encodeAudioWork({ ...render, input }, instrument)).toThrow('instrument input');
  expect(() => encodeAudioWork({ ...render, sidechain: input }, instrument)).toThrow('undeclared sidechain');
  expect(() => encodeAudioWork({ ...render, events: [zone] }, instrument)).toThrow('undeclared sample');
  expect(() => encodeAudioWork(span, hello)).toThrow('undeclared offline');
  expect(encodeAudioWork({ ...span, input }, { ...hello, offlineSpans: true }).meta.hasInput).toBe(true);
  const granted = { ...instrument, sidechain: true as const, samples: true as const };
  expect(encodeAudioWork({ ...render, sidechain: input, events: [zone] }, granted).meta.hasSidechain).toBe(true);
});

it('round trips the host-owned patch, deterministic seed and capture requests across control boundaries', () => {
  const state = { params: { gain: 0.85 }, device: { version: 1, seed: 181, tick: 2048, data: Uint8Array.of(1, 2) } };
  for (const type of ['capture', 'state.get', 'sample.drop']) {
    const command = { type, id: 'voice' };
    expect(control(command)).toEqual(command);
    expect(() => encodeShellSignal({ type, id: '' })).toThrow('control id');
  }
  expect(control({ type: 'state.set', state })).toEqual({ type: 'state.set', state });
  expect(reply({ type: 'state', id: 'answer', state })).toEqual({ type: 'state', id: 'answer', state });
  expect(reply({ type: 'state', id: 'gesture', state: null })).toHaveProperty('state', null);
  expect(() => encodeShellSignal({ type: 'state.set', state: { params: { gain: NaN } } })).toThrow();
  expect(() => control({ type: 'state.set', state: { samples: new Float32Array(2) } })).toThrow();
  expect(() => control({ type: 'state.set', state: new Uint8Array(65536) })).toThrow();
});

it('keeps gesture values, faults and performance reports independent of work replies', () => {
  const change = { type: 'param', id: 'gain', value: 1.25 } as const;
  expect(reply(change)).toStrictEqual(change);
  expect(reply({ type: 'fault', message: 'Processor failure' })).toHaveProperty('message', 'Processor failure');
  const report = {
    type: 'report', t0: 512, frames: 512, entries: [{ kind: 'limited', detail: 'Too many voices', note: 42, event: undefined }],
    summary: { inferred: 0, adjusted: 0, infeasible: 0, limited: 1 }, dropped: 0,
  } as const;
  expect(reply(report)).toEqual(report);
  expect(decodeDeviceSignal({ ...report, entries: [null, ...report.entries] })).toHaveProperty('dropped', 1);
});

it('keeps signals directional and disallows disguised renders, blocks and stray data', () => {
  const guest = new ShellSignalReceiver(() => true);
  for (const meta of [null, { type: 'render' }, { type: 'sample.load' }, { type: 'ready' }, { type: 'state.set' }]) {
    expect(() => guest.receive(meta)).toThrow(TypeError);
    expect(() => encodeShellSignal(meta)).toThrow(TypeError);
  }
  for (const meta of [
    undefined, { type: 'block' }, { type: 'param', id: 'gain', value: Infinity }, { type: 'state', id: 'answer' },
    { type: 'fault', message: '' }, { type: 'report', frames: 0 }, config,
  ]) expect(() => decodeDeviceSignal(meta)).toThrow(TypeError);
  expect(() => decodeDeviceSignal({ type: 'ready' }, Uint8Array.of(1))).toThrow('device signal');
  expect(() => guest.receive(config, Uint8Array.of(1))).toThrow('extra bytes');
});
