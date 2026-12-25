import { check, isHash, kinds, one, tag, tags, values, webUrl, type UnsignedEvent } from './wire.ts';
import { readLocators } from './files.ts';

export const moduleId = /^wubl:(device:[\w-]+|(?:sha256|flow|wasm):[a-f0-9]{64})$/;
export const webKinds = [5129, 15129, kinds.manifest];
export const modulePublicationKinds = Object.freeze([...webKinds, kinds.wasm]);
export type WebProtocol = 'napplet' | 'flow';

/** Check case and tag arity locally so untagged historical declarations remain discoverable. */
export function webProtocol(event: UnsignedEvent): WebProtocol | undefined {
  const selectors = tags(event, 'T');
  if (!selectors.length) return 'napplet';
  const first = selectors[0]!;
  if (selectors.length === 1 && first.length === 2 && (first[1] === 'flow' || first[1] === 'napplet')) return first[1];
}

function field(event: UnsignedEvent, key: string): string {
  const value = one(event, key);
  check(tags(event, key)[0]!.length === 2, 'Malformed module ' + key);
  return value;
}

function descriptor(event: UnsignedEvent) {
  if (event.kind === kinds.wasm) {
    check(/[^\s\u0085]/u.test(event.content), 'Missing Wasm description');
    check(!tags(event, 'T').length && field(event, 'flow') === 'wasm/1'
      && field(event, 'm') === 'application/wasm', 'Invalid FLOW file descriptor');
    const url = field(event, 'url');
    check(url.startsWith('https://') && !url.includes('#') && webUrl(url) === url, 'Invalid Wasm URL');
    const title = tags(event, 'title').length ? field(event, 'title') : 'device';
    return { projection: 'wasm', protocol: 'flow', version: 1, title, d: '' } as const;
  }
  const protocol = webProtocol(event);
  check(protocol && !tags(event, 'flow').length, 'Unsupported or ambiguous Web protocol');
  if (protocol === 'flow') check(event.content.trim(), 'Missing Web description');
  const required = protocol === 'flow' ? field : one;
  const d = event.kind === kinds.manifest ? required(event, 'd') : '';
  check(d || !tags(event, 'd').length, 'Unexpected module identifier');
  return { projection: 'iframe', protocol, title: tag(event, 'title') ?? (d || 'device'), d } as const;
}

/** Discovery metadata only. The host checks the original publication again before loading. */
export function readManifest(event: UnsignedEvent) {
  const info = descriptor(event);
  const x = info.protocol === 'flow' ? field(event, 'x') : one(event, 'x');
  const topics = values(event, 't');
  check(isHash(x) && topics.includes('wubl'), 'Expected a wubl manifest');
  return { family: 'manifest' as const, ...info, topics, hashes: [x],
    role: topics.includes('wubl-effect') ? 'effect' : topics.includes('wubl-instrument') ? 'instrument' : undefined,
    locators: readLocators(event).filter(l => l.transport === 'blossom') };
}
