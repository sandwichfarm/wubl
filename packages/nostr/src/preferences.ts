import { transports, type Transport } from './files.ts';
import { concerns, type Concern } from './settings.ts';
import { check, distinct, isRecord, isUInt, itemKinds, kinds, limit, one, tags, uint, unsigned, values, webUrl,
  type UnsignedEvent } from './wire.ts';

type Action = 'publish' | 'fetch' | 'seed';
export interface StoragePreferences {
  transports: { name: Transport; actions: Action[] }[];
  trackers?: string[];
  gateways?: string[];
  groups?: string[];
}

/** Classify literal hosts and local names. A host doing its own DNS must check resolved addresses too. */
export function isPrivateHost(hostname: string): boolean {
  let host: string;
  try {
    host = new URL('http://' + hostname).hostname.toLowerCase().replace(/\.$/, '');
  } catch { return true; }
  // IPv6 global unicast. Reject encoded IPv4, 6to4 and Teredo hints.
  if (host.startsWith('[')) return !/^\[[23][a-f0-9]{3}:/.test(host) || /^\[(2002:|2001:(0:|:))/.test(host);
  if (!host.includes('.') || /(?:^|\.)(localhost|local|localdomain|internal|home|lan|home\.arpa)$/.test(host)) return true;
  if (!/^[\d.]+$/.test(host)) return false;
  const [a, b] = host.split('.').map(Number) as [number, number];
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19));
}

/** Public endpoints are origins or conventional announce paths. Passkeys often hide in a URL path. */
function publicEndpoint(input: string, tracker: boolean) {
  try {
    // Inspect the original path before URL normalisation can collapse "/passkey/../announce".
    if (input.length > 2048 || !/^[a-z]+:\/\/[a-z\d.[\]:-]+(?:\/(?:announce(?:\.php)?\/?)?)?$/i.test(input)) return false;
    const url = new URL(input);
    if (isPrivateHost(url.hostname) || url.username || url.password) return false;
    if (tracker) return ['udp:', 'http:', 'https:', 'ws:', 'wss:'].includes(url.protocol);
    return url.protocol === 'https:' && url.pathname === '/';
  } catch { return false; }
}

const storageAlt = 'wubl storage preferences';
const encryptedAlt = 'wubl private settings (encrypted)';
const isTransport = (name: unknown): name is Transport => transports.some(t => t === name);
const isAction = (value: string): value is Action => ['publish', 'fetch', 'seed'].includes(value);

/** Only explicit public choices are encoded. Nothing is copied from private settings. */
export function storagePreferences(pubkey: string, input: StoragePreferences, createdAt?: number) {
  const result = input.transports.map(t => ['transport', t.name, ...distinct(t.actions)]);
  for (const tracker of input.trackers ?? []) result.push(['tracker', tracker]);
  for (const gateway of input.gateways ?? []) result.push(['gateway', gateway]);
  for (const group of input.groups ?? []) result.push(['group', group]);
  result.push(['alt', storageAlt]);
  const event = unsigned(pubkey, kinds.storage, result, '', createdAt);
  readPreferences(event, true);
  return event;
}

function readStorage(e: UnsignedEvent, writing: boolean) {
  check(!e.content, 'Public storage must have empty content');
  const alt = one(e, 'alt');
  if (writing) {
    check(alt === storageAlt && e.tags.every(t => t[0] === 'transport'
      || (t.length === 2 && ['alt', 'tracker', 'gateway', 'group'].includes(t[0]!))), 'Unexpected public field');
  }
  const transports = tags(e, 'transport').flatMap(([, name, ...actions]) => {
    if (isTransport(name) && actions.length && actions.every(isAction)) return [{ name, actions: distinct(actions) }];
    check(!writing, 'Invalid public transport');
    return [];
  });
  const safe = (key: string, valid: (s: string) => boolean) => {
    const list = values(e, key).filter(valid);
    check(!writing || list.length === tags(e, key).length, 'Unsafe public ' + key);
    return distinct(list);
  };
  return {
    family: 'storage' as const, transports,
    trackers: safe('tracker', t => publicEndpoint(t, true)), gateways: safe('gateway', g => publicEndpoint(g, false)),
    groups: safe('group', g => /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)+$/i.test(g)),
  };
}

function checkEncrypted(text: string) {
  // Check NIP-44 v2 framing before asking a signer to decrypt. The signer authenticates the ciphertext.
  check(text.length >= 132 && text.length < limit.event && /^[A-Za-z0-9+/]+={0,2}$/.test(text)
    && text.length % 4 === 0, 'Invalid NIP-44 payload');
  const bytes = atob(text);
  check(bytes.length >= 99 && bytes.charCodeAt(0) === 2 && btoa(bytes) === text, 'Invalid NIP-44 v2 envelope');
}

export function readPreferences(e: UnsignedEvent, writing = false) {
  if (e.kind === kinds.storage) return readStorage(e, writing);
  const d = one(e, 'd');
  if (e.kind === kinds.preferences) {
    const concern = concerns.find(c => d === 'wubl/prefs/' + c);
    check(concern && e.tags.every(t => t.length === 2 && (t[0] === 'd' || t[0] === 'alt'))
      && (!writing || one(e, 'alt') === encryptedAlt), 'Invalid private settings tags');
    checkEncrypted(e.content);
    return { family: 'preferences' as const, d, concern };
  }
  check(e.kind === kinds.draft && d.length <= 256 && e.tags.every(t => t.length === 2
    && ['d', 'k', 'expiration'].includes(t[0]!)), 'Invalid draft tags');
  const kind = uint(one(e, 'k'), 'draft kind');
  check(itemKinds.includes(kind), 'Unrecognized draft kind');
  if (e.content) checkEncrypted(e.content);
  return { family: 'draft' as const, d, kind, deleted: !e.content };
}

export interface TransportPreferences {
  format: 'wubl.prefs.transports/1';
  order: Transport[];
  giveBack: boolean;
  usenet?: { servers: { host: string; port: number; tls: boolean; user?: string; pass?: string; connections?: number }[] };
  ipfs?: { pinning: { endpoint: string; token: string }[] };
  bittorrent?: { passkeys: Record<string, string> };
}
export type PrivatePreferences = TransportPreferences | {
  format: 'wubl.prefs.studio/1';
  theme?: string;
  keyBindings?: Record<string, string>;
  midiLearn?: Record<string, string>;
  defaultModules?: Record<string, string>;
} | {
  format: 'wubl.prefs.agent/1';
  provider?: string;
  model?: string;
  mode?: string;
};

const optionalText = (s: unknown) => s === undefined || typeof s === 'string';
const textMap = (v: unknown) => isRecord(v) && Object.values(v).every(s => typeof s === 'string');
function fields(v: unknown, keys: string[]): asserts v is Record<string, unknown> {
  check(isRecord(v) && Object.keys(v).every(k => keys.includes(k)), 'Unexpected private settings field');
}

/** Bound the plaintext type after decryption too. Unknown versions never become active settings. */
export function parsePrivatePreferences(value: unknown, expected?: Concern) {
  check(isRecord(value), 'Invalid private settings');
  const concern = concerns.find(c => value.format === 'wubl.prefs.' + c + '/1');
  check(concern && (!expected || expected === concern), 'Unknown or mismatched preferences format');
  if (concern === 'agent') {
    fields(value, ['format', 'provider', 'model', 'mode']);
    check(Object.values(value).every(optionalText), 'Invalid agent settings');
  } else if (concern === 'studio') {
    fields(value, ['format', 'theme', 'keyBindings', 'midiLearn', 'defaultModules']);
    check(optionalText(value.theme) && [value.keyBindings, value.midiLearn, value.defaultModules]
      .every(v => v === undefined || textMap(v)), 'Invalid studio settings');
  } else {
    fields(value, ['format', 'order', 'giveBack', 'usenet', 'ipfs', 'bittorrent']);
    check(Array.isArray(value.order) && value.order.every(isTransport) && distinct(value.order).length === value.order.length
      && typeof value.giveBack === 'boolean', 'Invalid private transport choices');
    if (value.usenet !== undefined) {
      fields(value.usenet, ['servers']);
      check(Array.isArray(value.usenet.servers), 'Invalid Usenet servers');
      for (const s of value.usenet.servers) {
        fields(s, ['host', 'port', 'tls', 'user', 'pass', 'connections']);
        check(typeof s.host === 'string' && s.host && isUInt(s.port) && s.port > 0 && s.port <= 65535
          && typeof s.tls === 'boolean' && optionalText(s.user) && optionalText(s.pass)
          && (s.connections === undefined || (isUInt(s.connections) && s.connections > 0)), 'Invalid Usenet server');
      }
    }
    if (value.ipfs !== undefined) {
      fields(value.ipfs, ['pinning']);
      check(Array.isArray(value.ipfs.pinning), 'Invalid pinning services');
      for (const s of value.ipfs.pinning) {
        fields(s, ['endpoint', 'token']);
        check(typeof s.endpoint === 'string' && webUrl(s.endpoint) && typeof s.token === 'string', 'Invalid pinning service');
      }
    }
    if (value.bittorrent !== undefined) {
      fields(value.bittorrent, ['passkeys']);
      check(textMap(value.bittorrent.passkeys), 'Invalid tracker passkeys');
    }
  }
  return { concern, preferences: value as unknown as PrivatePreferences };
}

export function encryptedPreferences(pubkey: string, concern: Concern, ciphertext: string) {
  const e = unsigned(pubkey, kinds.preferences, [['d', 'wubl/prefs/' + concern], ['alt', encryptedAlt]], ciphertext);
  readPreferences(e, true);
  return e;
}
