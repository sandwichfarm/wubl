import { expect, it } from 'vitest';
import { decodeValue, encodeValue } from '@sandwichfarm/flow/cbor';
import {
  decodeDeviceSignal, encodeDeviceSignal, encodeShellSignal, isFlowSurfaceOutput, ShellSignalReceiver,
  type FlowSurfaceDraw, type FlowSurfaceOutput,
} from '../src/index.ts';

const color = '#ff00AA';
const pointer = { type: 'pointermove', pointerId: 0, x: -0.5, y: 33.25, width: 320, height: 120 };
const path = { op: 'path', width: 1.5, color: '#ff00AAb0', points: [1, 2, 3, 4] } as const;

function receive(message: unknown) {
  const guest = new ShellSignalReceiver(() => false);
  return guest.receive(decodeValue(encodeValue(encodeShellSignal(message))));
}

it('passes bounded frame, pointer and keyboard events to a display without a host handle', () => {
  for (const event of [
    { type: 'frame', time: 12.5, width: 320, height: 120 },
    ...['pointerdown', 'pointermove', 'pointerup', 'pointercancel'].map(type => ({ ...pointer, type })),
    ...['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map(key => ({ type: 'keydown', key, shift: true })),
  ]) {
    const message = { type: 'surface', event };
    expect(receive(message)).toEqual(message);
  }
  for (const event of [
    null, { type: 'keydown', key: 'q', shift: true }, { type: 'frame', time: -1, width: 320, height: 120 },
    { ...pointer, x: NaN }, { ...pointer, y: 4097 }, { ...pointer, pointerId: -1 }, { ...pointer, width: 0 },
    { ...pointer, height: 2049 }, { ...pointer, type: 'other' },
  ]) expect(() => encodeShellSignal({ type: 'surface', event })).toThrow('surface event');
});

it('validates the complete display list and multi-parameter gesture before delivery', () => {
  const draw: FlowSurfaceDraw[] = [
    { op: 'rect', x: -4096, y: 4096, w: 320, h: 120, color },
    { ...path, points: [1, 2, 3, 4] },
    { op: 'circle', x: 100, y: 10, r: 0.5, color },
    { op: 'text', x: 120, y: 40, size: 12, text: 'Cutoff • 440 Hz', color },
  ];
  const params = [{ id: 'cutoff', value: 440 }, { id: 'reso', value: 0.2 }];
  const output: FlowSurfaceOutput = { type: 'surface', draw };
  expect(isFlowSurfaceOutput(output)).toBe(true);
  expect(decodeDeviceSignal(decodeValue(encodeValue(encodeDeviceSignal(output).meta)))).toEqual(output);
  expect(isFlowSurfaceOutput({ type: 'surface', draw: [] })).toBe(true);
  expect(isFlowSurfaceOutput({ type: 'surface', params })).toBe(true);
  expect(isFlowSurfaceOutput({ type: 'surface', draw, params })).toBe(false);
  const max = { ...path, points: Array.from({ length: 1024 }, (_, i) => i) };
  expect(isFlowSurfaceOutput({ type: 'surface', draw: [max] })).toBe(true);
  expect(isFlowSurfaceOutput({ type: 'surface', draw: [path, max] })).toBe(false);
});

it('blocks unknown primitives, invalid geometry, out-of-budget text, paths and parameter bursts', () => {
  const xy = { x: 0, y: 0, color };
  for (const command of [
    null, { ...xy, op: 'image' }, { ...xy, op: 'rect', w: -1, h: 2 }, { ...xy, op: 'circle', r: 4100 },
    { ...xy, op: 'text', text: 'x'.repeat(129), size: 12 }, { ...xy, op: 'text', text: 'x', size: 5 },
    { ...xy, op: 'circle', x: Infinity, r: 1 }, { ...path, points: [0, 0, 1, 1, 2] }, { ...path, width: 33 },
    { ...path, color: 'rgb(0 0 0)' }, { ...path, points: [0, 0, 1, NaN] }, { ...path, points: Array(4) },
  ]) expect(() => decodeDeviceSignal({ type: 'surface', draw: [command] })).toThrow('surface update');
  const param = { id: 'gain', value: 0.5 };
  for (const item of [
    null, { type: 'other' }, { type: 'surface' }, { type: 'surface', params: [] },
    { type: 'surface', params: [param, param] }, { type: 'surface', params: [{ ...param, value: NaN }] },
    { type: 'surface', params: Array.from({ length: 5 }, (_, i) => ({ id: String(i), value: i })) },
    { type: 'surface', draw: Array(65).fill(path) },
  ]) expect(isFlowSurfaceOutput(item)).toBe(false);
});

it('keeps the motion request, host permission decision and timed sensor samples directional', () => {
  for (const enabled of [false, true]) {
    const request = { type: 'motion', enabled } as const;
    expect(decodeDeviceSignal(encodeDeviceSignal(request).meta)).toEqual(request);
    expect(() => encodeShellSignal(request)).toThrow('motion event');
  }
  for (const status of ['on', 'off', 'unavailable', 'denied']) {
    const message = { type: 'motion', status };
    expect(receive(message)).toEqual(message);
    expect(() => decodeDeviceSignal(message)).toThrow('motion request');
  }
  const sample = { type: 'motion', status: 'sample', frame: 96000, beta: -180, gamma: 90, angle: 90 };
  for (const angle of [0, 90, 180, 270]) {
    expect(receive({ ...sample, angle })).toEqual({ ...sample, angle });
  }
  for (const patch of [{ frame: 0.5 }, { frame: -1 }, { beta: -181 }, { gamma: 91 }, { angle: 360 }]) {
    expect(() => encodeShellSignal({ ...sample, ...patch })).toThrow('motion event');
  }
});

it('limits fullscreen requests to an intent and leaves availability and activity with the host', () => {
  const intent = { type: 'fullscreen', enabled: true } as const;
  const status = { type: 'fullscreen', available: true, active: false };
  expect(decodeDeviceSignal(encodeDeviceSignal(intent).meta)).toEqual(intent);
  expect(receive(status)).toEqual(status);
  expect(() => encodeShellSignal(intent)).toThrow('fullscreen status');
  expect(() => decodeDeviceSignal(status)).toThrow('fullscreen request');
});
