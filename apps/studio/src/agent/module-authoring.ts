import { parseStrictDocument } from '@sandwichfarm/flow/strict';
import { sha256Hex } from '@wubl/host';
import type { DeviceRef } from '@wubl/engine';
import { isLocalKind, loadLocalModule, localKind, moduleHtml, moduleSource } from '../modules.ts';
import { refusedCopy, samePin } from '../module-kind.ts';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import type { Store } from '../state.svelte.ts';
import { oneOf, str, ToolError } from './args.ts';

const FORMATS = ['flow', 'javascript'] as const;
type Format = typeof FORMATS[number];

export const FORMAT = {
  type: 'string', enum: FORMATS,
  description: 'Use flow for a complete restricted FLOW HTML document. Omit for historical wubl.runDevice JavaScript or to keep the current format when patching.',
};

export interface Target {
  readonly kind: string;
  readonly src: NonNullable<Awaited<ReturnType<Store['moduleBytes']>>>;
  readonly ref?: DeviceRef;
  readonly position?: { readonly track: number; readonly slot: number };
}

/** A rejected archive copy belongs to its slot. A live or cached publication cannot replace it. */
export function copyRefusal(ref: DeviceRef) {
  const reason = refusedCopy(ref);
  return reason === undefined ? undefined : `The copy saved with the song was refused. ${reason}`.trimEnd();
}

function checkCopy(ref: DeviceRef) {
  const error = copyRefusal(ref);
  if (error !== undefined) throw new ToolError(error);
}

export function instanceHello(store: Store, ref: DeviceRef) {
  checkCopy(ref);
  return store.hello(ref) ?? store.studio.helloOfKind(ref.kind);
}

/** Select the installed instance's bytes, even when the registry has a newer build. */
export function instancePin(store: Store, ref: DeviceRef) {
  checkCopy(ref);
  const live = store.studio.deviceInfo(ref.id);
  if (live?.kind === ref.kind && live.pin) {
    if (ref.pin && !samePin(ref.pin, live.pin)) throw new ToolError('Module changed. Check this slot again.');
    return live.pin;
  }
  return ref.pin ?? null;
}

function flowDocument(html: string) {
  try {
    return parseStrictDocument(html);
  } catch (error) {
    throw new ToolError(error instanceof Error ? error.message : String(error));
  }
}

/** Only an explicit format selects the document binding. Never retry a failed document as JavaScript. */
export function authorModule(title: string, value: unknown, format: unknown = 'javascript') {
  if (oneOf(format, FORMATS, 'format') === 'flow') {
    const html = str(value, 'code', 1024 * 1024);
    const doc = flowDocument(html);
    return { html, options: { title: doc.title, source: html, sourceFormat: 'html', protocol: 'flow' } } as const;
  }
  const code = str(value, 'code', 400_000);
  if (code.trimStart().startsWith('<')) throw new ToolError('For a complete HTML document, set format to flow.');
  return { html: moduleHtml(title, code), options: { title, source: code, sourceFormat: 'javascript', protocol: 'napplet' } } as const;
}

/** No application grant can travel from an edited or copied module into quarantine. */
export async function draftSource(draft: ReturnType<typeof authorModule>) {
  const { html, options: { title, protocol } } = draft;
  const hash = await sha256Hex(html);
  return { address: localKind(hash, { protocol }), hash, html, title, protocol, projection: 'iframe' } as const;
}

export async function editableSource({ kind, src }: Target) {
  if (BUNDLED_DEVICES.some(d => d.id === kind)) {
    throw new ToolError(`${src.title} is a bundled module. Import editable source as a new FLOW module to change it.`);
  }
  const local = isLocalKind(kind);
  const record = local ? await loadLocalModule(kind) : src.eventId ? src : null;
  const code = record && moduleSource(record);
  if (!code) throw new ToolError('No editable source here. Ask for the original source before offering a FLOW fork.');
  const format: Format = record.protocol === 'flow' ? 'flow' : 'javascript';
  if (format === 'flow') flowDocument(code);
  return { code, format, local };
}
