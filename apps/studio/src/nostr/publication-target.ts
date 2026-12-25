import { kinds, validateUnsigned, verifyEnvelope, type UnsignedEvent } from '@wubl/nostr';
import { getEventHash } from 'nostr-tools/pure';
import { parseLocalKind } from '../module-kind.ts';
import type { JobEntry, JobFile } from './queue.ts';
import { onServers } from './release-assets.ts';

/** Replace server hints on the unsigned template without modifying signed events. */
export function withServers(template: UnsignedEvent, servers: readonly string[]): UnsignedEvent {
  return { ...template, tags: [...template.tags.filter(t => t[0] !== 'server').map(t => [...t]), ...[...new Set(servers)].map(s => ['server', s])] };
}

/** Preview and signing use the same event placement. Kind 1063 binds one exact file URL. */
export function placePublication(event: UnsignedEvent, servers: readonly string[], unlisted: boolean): UnsignedEvent {
  if (event.kind === kinds.wasm) {
    const server = servers[0]?.replace(/\/+$/, '');
    if (!server) throw new Error('publishing a Wasm module needs a file server');
    const hash = event.tags.find(t => t[0] === 'x')?.[1];
    const tags = [...event.tags.filter(t => t[0] !== 'url'), ['url', server + '/' + hash]];
    const result = { ...event, tags };
    validateUnsigned(result, event.created_at);
    return result;
  }
  return onServers(event.kind === kinds.manifest || unlisted ? withServers(event, servers) : event, servers);
}

/** A restored draft must still describe the binding approved for this lineage. */
export function checkModuleTarget(key: string, event: UnsignedEvent) {
  if (!key.startsWith('module:')) return;
  const pin = parseLocalKind(key.slice(7));
  if (!pin || (pin.protocol === 'napplet' && event.kind === kinds.module)) return;
  const expected = pin.projection === 'wasm' ? kinds.wasm : kinds.manifest;
  const protocol = event.kind === kinds.wasm ? 'flow' : event.tags.find(t => t[0] === 'T')?.[1] ?? 'napplet';
  if (event.kind !== expected || pin.protocol !== protocol) throw new Error('module publication changed binding');
  validateUnsigned(event, event.created_at);
  if (expected === kinds.manifest && protocol === 'flow') {
    const d = event.tags.find(t => t[0] === 'd')![1]!;
    if (!d.startsWith('flow-') || !d.endsWith('-' + pin.hash.slice(0, 16))) {
      throw new Error('module publication changed its fork address');
    }
  }
}

/** Require the queued upload to supply the bytes named by the signed descriptor. */
export function checkQueuedTarget(entry: JobEntry, files: readonly JobFile[]) {
  const event = entry.signed ?? entry.template;
  checkModuleTarget(entry.assetKey, event);
  if (!isFlowModule(entry.assetKey)) return;
  if (entry.signed && verifyEnvelope(entry.signed).id !== templateHash(entry.template)) {
    throw new Error('signed module differs from its reviewed template');
  }
  const digest = event.tags.find(t => t[0] === 'x')?.[1];
  if (!files.some(f => f.sha === digest && f.assetKeys.includes(entry.assetKey))) {
    throw new Error('module publication differs from its upload');
  }
}

export const templateHash = (e: UnsignedEvent) => getEventHash({ ...e, tags: e.tags.map(t => [...t]) });
const isFlowModule = (key: string) => key.startsWith('module:flow:') || key.startsWith('module:wasm:');

/** A secondary mirror alone cannot serve the one URL a signed Wasm event names. */
export function moduleAvailable(entry: JobEntry, files: readonly JobFile[]): boolean {
  if (!isFlowModule(entry.assetKey)) return true;
  const event = entry.signed!;
  const digest = event.tags.find(t => t[0] === 'x')![1];
  const file = files.find(f => f.sha === digest)!;
  return Object.entries(file.servers).some(([base, result]) => {
    if (result.status !== 'present' && result.status !== 'uploaded') return false;
    return event.kind === kinds.wasm
      ? event.tags.some(t => t[0] === 'url' && t[1] === base.replace(/\/+$/, '') + '/' + digest)
      : event.tags.some(t => t[0] === 'server' && t[1] === base);
  });
}
