import { check, isHash, kinds, one, tag, tags, values, webUrl, type UnsignedEvent } from './wire.ts';
import { readLocators } from './files.ts';
import type { Role } from './items.ts';
import { webKinds, webProtocol, type WebProtocol } from './web-selector.ts';
export { webKinds, webProtocol, type WebProtocol };

export const moduleId = /^wubl:(device:[\w-]+|(?:sha256|flow|wasm):[a-f0-9]{64})$/;
export const modulePublicationKinds = Object.freeze([...webKinds, kinds.wasm]);

interface ModuleDeclaration {
  d: string;
  hash: string;
  title: string;
  role: Role;
  protocol?: WebProtocol;
  projection?: 'iframe' | 'wasm';
}

/** Preserve existing tag order. The signing queue adds the exact Wasm URL after choosing a destination. */
export function moduleDeclaration(input: ModuleDeclaration): Pick<UnsignedEvent, 'kind' | 'tags'> {
  const { d, hash, title, role, projection = 'iframe', protocol = 'napplet' } = input;
  const fields = [['x', hash], ['title', title]];
  if (projection === 'wasm') {
    check(protocol === 'flow', 'inconsistent Wasm publication');
    return { kind: kinds.wasm, tags: [...fields,
      ['m', 'application/wasm'], ['flow', 'wasm/1'], ['t', 'wubl'], ['t', 'wubl-' + role]] };
  }
  check(projection === 'iframe' && (protocol === 'napplet' || protocol === 'flow'), 'Unsupported Web protocol');
  if (protocol === 'flow') fields.push(['T', 'flow']);
  return { kind: kinds.manifest, tags: [['d', d], ...fields] };
}

function field(event: UnsignedEvent, key: string): string {
  const value = one(event, key);
  check(tags(event, key)[0]!.length === 2, 'Malformed module ' + key);
  return value;
}

/** Read selectors from a draft. Full event validation still runs after URL and server placement. */
export function moduleProtocol(event: UnsignedEvent): WebProtocol {
  if (event.kind === kinds.wasm) {
    check(!tags(event, 'T').length && field(event, 'flow') === 'wasm/1'
      && field(event, 'm') === 'application/wasm', 'Invalid FLOW file descriptor');
    return 'flow';
  }
  const protocol = webProtocol(event);
  check(webKinds.includes(event.kind) && protocol && !tags(event, 'flow').length, 'Unsupported or ambiguous Web protocol');
  return protocol;
}

function descriptor(event: UnsignedEvent) {
  if (event.kind === kinds.wasm) {
    check(/[^\s\u0085]/u.test(event.content), 'Missing Wasm description');
    moduleProtocol(event);
    const url = field(event, 'url');
    check(url.startsWith('https://') && !url.includes('#') && webUrl(url) === url, 'Invalid Wasm URL');
    const title = tags(event, 'title').length ? field(event, 'title') : 'device';
    return { projection: 'wasm', protocol: 'flow', version: 1, title, d: '' } as const;
  }
  const protocol = moduleProtocol(event);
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
