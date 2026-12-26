import type { DevicePin, DeviceRef } from '@wubl/engine';

/** Unqualified historical bytes are always HTML with the original binding. */
export type ModulePayload =
  | { readonly html: string; readonly protocol?: 'napplet' | 'flow'; readonly projection?: 'iframe'; readonly wasm?: never }
  | { readonly wasm: Uint8Array; readonly protocol: 'flow'; readonly projection: 'wasm'; readonly html?: never };

export interface ModuleMetadata {
  readonly title: string;
  /** Exact editable text, kept independently of the executable document. */
  readonly source?: string;
  readonly sourceFormat?: 'javascript' | 'html';
  readonly parent?: string;
  readonly note?: string;
  readonly at?: number;
}

export type LocalModule = ModuleMetadata & ModulePayload;

const LOCAL = /^(sha256|flow|wasm):([0-9a-f]{64})$/;
export const isLocalKind = (kind: string): boolean => LOCAL.test(kind);

export function localKind(hash: string, source: Partial<Pick<DevicePin, 'protocol' | 'projection'>> = {}): string {
  const prefix = source.projection === 'wasm' ? 'wasm' : source.protocol === 'flow' ? 'flow' : 'sha256';
  return `${prefix}:${hash}`;
}

export function parseLocalKind(kind: string): DevicePin | undefined {
  const m = LOCAL.exec(kind);
  if (!m) return;
  return { hash: m[2]!, protocol: m[1] === 'sha256' ? 'napplet' : 'flow', projection: m[1] === 'wasm' ? 'wasm' : 'iframe' };
}

export function modulePath(kind: string): string {
  const pin = parseLocalKind(kind);
  if (!pin) throw new Error('invalid local module identifier');
  return `modules/${pin.hash}.${pin.projection === 'wasm' ? 'wasm' : 'html'}`;
}

export function samePin(a?: DevicePin, b?: DevicePin): boolean {
  return a === b || (!!a && !!b && a.hash === b.hash && a.protocol === b.protocol && a.projection === b.projection && a.eventId === b.eventId);
}

/** A refusal belongs only to the original unpinned address. Explicit replacements carry their own pin. */
export function refusedCopy(ref: DeviceRef): string | undefined {
  if (!ref.pin && ref.refusedCopy?.address === ref.kind) return ref.refusedCopy.reason;
}

export function sameSource(a: DeviceRef, b: DeviceRef): boolean {
  return a.kind === b.kind && samePin(a.pin, b.pin) && refusedCopy(a) === refusedCopy(b);
}
