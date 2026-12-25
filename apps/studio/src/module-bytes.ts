import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { isLocalKind, localKind, parseLocalKind, type LocalModule, type ModuleMetadata, type ModulePayload } from './module-kind.ts';

const utf8 = new TextEncoder();
const htmlDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const unpaired = /[\ud800-\udfff]/u;

export const hexOf = (bytes: Uint8Array) => bytesToHex(sha256(bytes));

export function moduleBytes(m: ModulePayload): Uint8Array {
  return m.projection === 'wasm' ? m.wasm : utf8.encode(m.html);
}

export interface LoadOptions extends Partial<ModuleMetadata> {
  readonly protocol?: 'napplet' | 'flow';
  readonly track?: number;
  readonly place?: boolean;
}

export function prepareLocal(input: string | Uint8Array, opts: LoadOptions, maxBytes: number) {
  const binary = input instanceof Uint8Array;
  if (opts.protocol !== undefined && opts.protocol !== 'napplet' && opts.protocol !== 'flow') return 'unknown module binding';
  if (binary && opts.protocol !== 'flow') return 'a compiled module needs an explicit FLOW binding';
  if (binary ? !input.length : typeof input !== 'string' || !input.trim()) return 'no module bytes';
  if (binary && !(input.buffer instanceof ArrayBuffer)) return 'module bytes must be private';
  if (!binary && unpaired.test(input)) return 'module text is not valid Unicode';
  if (input.length > maxBytes) return 'module is larger than 8 MiB';
  if (opts.sourceFormat === 'html' && opts.source !== input) return 'module source does not match its document';
  const payload: ModulePayload = binary
    ? { wasm: new Uint8Array(input), protocol: 'flow', projection: 'wasm' }
    : { html: input, protocol: opts.protocol ?? 'napplet', projection: 'iframe' };
  const bytes = moduleBytes(payload);
  if (bytes.length > maxBytes) return 'module is larger than 8 MiB';
  const hash = hexOf(bytes);
  const address = localKind(hash, payload);
  return { ...payload, address, title: opts.title?.trim() || 'module', hash };
}

/** Recheck stored bytes before use. The namespace and explicit selector must agree. */
export function matchesLocalKind(kind: string, m: LocalModule): boolean {
  if (m.projection === 'wasm') {
    if (m.protocol !== 'flow' || !(m.wasm instanceof Uint8Array) || !(m.wasm.buffer instanceof ArrayBuffer) || m.html !== undefined) return false;
  } else {
    if (m.projection !== undefined && m.projection !== 'iframe') return false;
    if (m.protocol !== undefined && m.protocol !== 'flow' && m.protocol !== 'napplet') return false;
    if (typeof m.html !== 'string' || unpaired.test(m.html) || m.wasm !== undefined) return false;
    if (m.sourceFormat === 'html' && m.source !== m.html) return false;
  }
  return localKind(hexOf(moduleBytes(m)), m) === kind;
}

function metadata(m: Record<string, unknown>): ModuleMetadata {
  return {
    title: typeof m.title === 'string' && m.title || 'module',
    ...(typeof m.source === 'string' ? { source: m.source } : {}),
    ...(m.sourceFormat === 'html' || m.sourceFormat === 'javascript' ? { sourceFormat: m.sourceFormat } : {}),
    ...(typeof m.parent === 'string' && isLocalKind(m.parent) ? { parent: m.parent } : {}),
    ...(typeof m.note === 'string' && m.note ? { note: m.note } : {}),
    ...(typeof m.at === 'number' ? { at: m.at } : {}),
  };
}

/** The archive carries HTML as exact UTF-8 bytes and Wasm as opaque binary. */
export function readModule(kind: string, bytes: Uint8Array, m: Record<string, unknown>): LocalModule {
  const pin = parseLocalKind(kind)!;
  if (hexOf(bytes) !== pin.hash) throw new Error(`module ${pin.hash.slice(0, 8)} does not match its hash`);
  const protocol = m.protocol === undefined ? 'napplet' : m.protocol;
  const projection = m.projection === undefined ? 'iframe' : m.projection;
  if (protocol !== pin.protocol || projection !== pin.projection) throw new Error('module binding does not match its kind');
  const fields = metadata(m);
  if (projection === 'wasm') return { ...fields, wasm: bytes, protocol: 'flow', projection };
  const html = htmlDecoder.decode(bytes);
  if (fields.sourceFormat === 'html' && fields.source !== html) throw new Error('module source does not match its document');
  return { ...fields, html, ...(m.protocol === undefined ? {} : { protocol: pin.protocol }), ...(m.projection === undefined ? {} : { projection: 'iframe' }) };
}
