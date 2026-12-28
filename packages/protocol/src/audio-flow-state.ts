import { encodeValue, MAX_METADATA_BYTES } from '@sandwichfarm/flow/cbor';
import { integer, record, requireAudio } from './audio-flow-fields.ts';
import { signalBytes } from './audio-flow-spans.ts';
import { flowPayload } from './flow.ts';
import type { StateSet } from './index.ts';

export type Signal = { meta: unknown; data?: Uint8Array };
type Send = (meta: unknown, data?: Uint8Array) => boolean;

const MAX_UNITS = 131_072;
// The four-field surface map uses 56 padded CBOR bytes after the 32-byte prefix.
const DIRECT_UNITS = (256 * 1024 - 32 - 56) / 2;
const PREFIX_UNITS = 128;
const WIDE = /[^\u0000-\u00ff]/;
const UNPAIRED = /[\ud800-\udfff]/u;

export function checkStateLength(value: unknown): void {
  if (typeof value === 'string') requireAudio(value.length <= MAX_UNITS, 'state length');
}

/** Inspect the caller's patch before a private worker could clone its text.
 * Keep the admitted state reference until the host takes its snapshot. */
export function statePatch(message: unknown): StateSet {
  requireAudio(record(message) && Object.getOwnPropertyDescriptor(message, 'type')?.value === 'state.set', 'state patch');
  const field = Object.getOwnPropertyDescriptor(message, 'state');
  const state: unknown = field?.value;
  requireAudio(field?.enumerable && state !== undefined && !Object.hasOwn(message, 'units')
    && !Object.hasOwn(message, 'format'), 'state patch');
  if (record(state)) {
    const device = Object.getOwnPropertyDescriptor(state, 'device');
    requireAudio(!device || device.enumerable && Object.hasOwn(device, 'value'), 'state device');
    checkStateLength(device?.value);
  }
  return { type: 'state.set', state };
}

function stateBytes(text: string, narrow: boolean): Uint8Array {
  requireAudio(typeof text === 'string' && text.length <= MAX_UNITS, 'state length');
  const data = new Uint8Array(text.length * (narrow ? 1 : 2));
  const view = new DataView(data.buffer);
  for (let i = 0; i < text.length; i++) {
    if (narrow) data[i] = text.charCodeAt(i);
    else view.setUint16(i * 2, text.charCodeAt(i), true);
  }
  return data;
}

function readText(data: Uint8Array | undefined, units: number, narrow = false): string {
  requireAudio(data, 'state bytes');
  const view = signalBytes(data);
  requireAudio(view.byteLength === units * (narrow ? 1 : 2), 'state bytes');
  let value = '';
  for (let i = 0; i < units; i++) value += String.fromCharCode(narrow ? view.getUint8(i) : view.getUint16(i * 2, true));
  return value;
}

function binary(meta: object, text: string): Signal {
  const narrow = !WIDE.test(text);
  return {
    meta: flowPayload({ ...meta, units: text.length, format: narrow ? 'latin1/1' : 'utf16le/1' }),
    data: stateBytes(text, narrow),
  };
}

export function stateText(meta: Record<string, unknown>, data?: Uint8Array): string {
  const { units, format } = meta;
  requireAudio(Object.keys(meta).length === 4 && integer(units, 1, MAX_UNITS), 'state length');
  const narrow = format === 'latin1/1';
  requireAudio(narrow || format === 'utf16le/1', 'state format');
  requireAudio(meta.type !== 'state' || narrow || units <= DIRECT_UNITS, 'surface size');
  return readText(data, units, narrow);
}

// Keep old metadata-only guests working for every patch they could already read.
// The exact CBOR budget includes parameter names and all surrounding fields.
function fitsInline(meta: unknown, device: string): boolean {
  if (device.length > MAX_METADATA_BYTES || UNPAIRED.test(device)) return false;
  try {
    encodeValue(meta);
    return true;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    // The binary path still has to pass the same validator for all other fields.
    return false;
  }
}

export function restoreSignal(control: StateSet): Signal {
  const meta = flowPayload(control);
  if (!record(control.state) || typeof control.state.device !== 'string') return { meta };
  const { device, ...state } = control.state;
  if (fitsInline(meta, device)) return { meta };
  return binary({ type: 'state.set', state }, device);
}

export function surfaceSignal(text: string): Signal {
  checkStateLength(text);
  const meta = { type: 'state', id: 'surface' };
  if (text.length <= 16_384 && !UNPAIRED.test(text)) return { meta: { ...meta, state: text } };
  requireAudio(text.length <= DIRECT_UNITS || !WIDE.test(text), 'surface continuation required');
  return binary(meta, text);
}

/** A Signal batch includes framing. The largest UTF-16 saves need a second
 * callback. Only a matching receipt on the same session releases the tail. */
export class SurfaceStateSender {
  private serial = 0;
  private tail?: Uint8Array;
  private readonly send: Send;

  constructor(send: Send) { this.send = send; }

  save(text: string) {
    requireAudio(!this.tail, 'pending surface save');
    requireAudio(typeof text === 'string' && text.length <= MAX_UNITS, 'state length');
    if (text.length <= DIRECT_UNITS || !WIDE.test(text)) {
      const { meta, data } = surfaceSignal(text);
      requireAudio(this.send(meta, data), 'surface save refused');
      return;
    }
    const serial = this.serial + 1;
    const prefix = stateBytes(text.slice(0, PREFIX_UNITS), false);
    requireAudio(this.send({ type: 'state.begin', units: text.length, serial }, prefix), 'surface save refused');
    this.serial = serial;
    this.tail = stateBytes(text.slice(PREFIX_UNITS), false);
  }

  accept(meta: unknown, data?: Uint8Array): boolean {
    if (!record(meta) || meta.type !== 'state.ack') return false;
    const tail = this.tail;
    this.clear();
    requireAudio(tail && !data?.byteLength && Object.keys(meta).length === 2 && meta.serial === this.serial, 'surface receipt');
    requireAudio(this.send({ type: 'state.end', serial: this.serial }, tail), 'surface continuation refused');
    return true;
  }

  clear() { this.tail = undefined; }
}

/** Keep only the small decoded prefix. No field reaches the application until
 * the complete state arrives and still belongs to the current patch. */
export class SurfaceStateReceiver {
  private serial = 0;
  private active?: { units: number; prefix: string; stale: boolean };

  get pending(): boolean { return !!this.active; }

  begin(meta: Record<string, unknown>, data?: Uint8Array): { type: 'state.ack'; serial: number } {
    const { units, serial } = meta;
    requireAudio(meta.type === 'state.begin' && !this.active && Object.keys(meta).length === 3 && serial === this.serial + 1, 'surface sequence');
    requireAudio(integer(units, DIRECT_UNITS + 1, MAX_UNITS), 'surface length');
    this.active = { units, prefix: readText(data, PREFIX_UNITS), stale: false };
    this.serial = serial;
    return { type: 'state.ack', serial };
  }

  finish(meta: Record<string, unknown>, data?: Uint8Array): { type: 'state'; id: 'surface'; state: string } | undefined {
    const active = this.active;
    this.clear();
    requireAudio(meta.type === 'state.end' && active && Object.keys(meta).length === 2 && meta.serial === this.serial, 'surface sequence');
    const tail = readText(data, active.units - PREFIX_UNITS);
    if (!active.stale) return { type: 'state' as const, id: 'surface', state: active.prefix + tail };
  }

  supersede() { if (this.active) this.active.stale = true; }
  clear() { this.active = undefined; }
}
