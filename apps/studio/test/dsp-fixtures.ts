import { readFileSync } from 'node:fs';
import { definition as poly } from '../../../devices/poly/src/device.ts';
import { definition as saturate } from '../../../devices/fx-saturate/src/device.ts';
import type { Modules, Stage } from '../../../experiments/dsp-wasm/host/chain.ts';
import { WASM_PARAM_IDS, type WasmDeviceKind } from '../../../experiments/dsp-wasm/host/kernel.ts';
import type { DeviceEvent } from '../../../packages/protocol/src/index.ts';

export const rate = 48000;
export const start = 4096;
const root = new URL('../../../experiments/dsp-wasm/wasm/', import.meta.url);
const kinds = ['poly', 'fx-saturate'] as const;
export const modules = Object.fromEntries(kinds.map(kind => [kind, new WebAssembly.Module(bytes(kind))])) as Modules;
export const polyPatch = Object.fromEntries(poly.params.map(param => [param.id, param.default]));
export const fxPatch = Object.fromEntries(saturate.params.map(param => [param.id, param.default]));
export const instrument = stage('poly', polyPatch);
export const dryFx = stage('fx-saturate', { ...fxPatch, mix: 0 });

function bytes(kind: WasmDeviceKind): Uint8Array<ArrayBuffer> {
  return new Uint8Array(readFileSync(new URL(`${kind}.wasm`, root)));
}

export function stage(kind: WasmDeviceKind, params: Record<string, number>): Stage {
  return { kind, params: WASM_PARAM_IDS[kind].map(id => params[id]!) };
}

export function on(t: number, note = 60, vel = 0.8): DeviceEvent {
  return { kind: 'on', t, note, vel };
}

export function param(t: number, id: string, value: number): DeviceEvent {
  return { kind: 'param', t, id, value };
}

export function panic(t: number): DeviceEvent {
  return { kind: 'panic', t };
}

export class TestPort {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly posted: unknown[] = [];
  receive(data: unknown) { this.onmessage?.({ data }); }
  postMessage(data: unknown, transfer: Transferable[] = []) { this.posted.push(structuredClone(data, { transfer })); }
}
