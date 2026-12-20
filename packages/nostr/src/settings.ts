import { BehaviorSubject, type Observable } from 'rxjs';
import { transports, type Transport } from './files.ts';
import { address, check, distinct, isHash, isRecord, isUInt, kinds, relayUrl, type KindName } from './wire.ts';

export const concerns = ['transports', 'studio', 'agent'] as const;
export type Concern = typeof concerns[number];
/** How DISCOVER draws waveforms. Auto prefers the author's hint and measures verified audio when it's missing. */
export type WaveformSource = 'auto' | 'publisher' | 'local';
export type PublicAction = Exclude<KindName, 'draft' | 'preferences' | 'receipt'>;
export type PromptType = PublicAction | 'migration' | 'conversation' | 'draft.save' | 'draft.open' | 'draft.delete'
  | `preferences.${Concern}.${'open' | 'save'}`;

/** Signing derives its prompt from the operation. Only these keys can be remembered. */
export const promptTypes: readonly PromptType[] = Object.freeze([
  ...(Object.keys(kinds) as KindName[]).filter((k): k is PublicAction => !['draft', 'preferences', 'receipt'].includes(k)),
  'migration', 'conversation', 'draft.save', 'draft.open', 'draft.delete',
  ...concerns.flatMap(c => ['preferences.' + c + '.save', 'preferences.' + c + '.open'] as PromptType[]),
] as PromptType[]);

export interface NostrSettings {
  relays: string[];
  /** Asked only for people's public lists: profiles (0), follows (3) and relay lists (10002). */
  lookupRelays: string[];
  searchRelays: string[];
  privateRelays: string[];
  blockedRelays: string[];
  authors: string[];
  curators: string[];
  crates: string[];
  timeoutMs: number;
  maxRelays: number;
  maxEventsPerRequest: number;
  maxAuthors: number;
  waveformSource: WaveformSource;
  allowPrivateHints: boolean;
  transports: Transport[];
  giveBack: boolean;
  skipPrompts: PromptType[];
}

/**
 * Local, account-scoped choices only. Adding a setting requires a group, default and validator.
 * Secrets and private preferences are never part of this snapshot.
 */
export const settingGroups = {
  relays: 'network', lookupRelays: 'network', searchRelays: 'network', privateRelays: 'network', blockedRelays: 'network',
  timeoutMs: 'network', maxRelays: 'network', maxEventsPerRequest: 'network', allowPrivateHints: 'network',
  authors: 'discovery', curators: 'discovery', crates: 'discovery', maxAuthors: 'discovery', waveformSource: 'discovery',
  transports: 'files', giveBack: 'files', skipPrompts: 'signing',
} as const satisfies Record<keyof NostrSettings, string>;

export function defaultSettings(): NostrSettings {
  return {
    relays: ['wss://relay.damus.io/', 'wss://nos.lol/', 'wss://relay.primal.net/', 'wss://relay.nostr.band/'],
    lookupRelays: ['wss://purplepag.es/', 'wss://indexer.coracle.social/', 'wss://relay.vertexlab.io/'],
    searchRelays: [], privateRelays: [], blockedRelays: [], authors: [], curators: [], crates: [],
    timeoutMs: 60_000, maxRelays: 20, maxEventsPerRequest: 5000, maxAuthors: 1000, allowPrivateHints: false,
    waveformSource: 'auto', transports: [...transports], giveBack: false, skipPrompts: [],
  };
}

function list<T extends string>(input: unknown, accept: (v: string) => boolean, max = 10_000): T[] {
  check(Array.isArray(input) && input.length <= max && input.every(v => typeof v === 'string' && accept(v)),
    'Invalid settings list');
  return distinct(input);
}
function relayList(input: unknown) {
  return distinct(list<string>(input, url => !!relayUrl(url), 500).map(url => relayUrl(url)!));
}
function bound(value: unknown, max: number) {
  check(isUInt(value) && value > 0 && value <= max, 'Invalid settings limit');
  return value;
}

export function validateSettings(input: unknown): NostrSettings {
  check(isRecord(input) && Object.keys(input).every(k => Object.hasOwn(settingGroups, k)), 'Unknown setting');
  const v = { ...defaultSettings(), ...input };
  check(typeof v.giveBack === 'boolean' && typeof v.allowPrivateHints === 'boolean', 'Invalid boolean setting');
  check(v.waveformSource === 'auto' || v.waveformSource === 'publisher' || v.waveformSource === 'local', 'Invalid waveform source');
  const valid: NostrSettings = {
    relays: relayList(v.relays), lookupRelays: relayList(v.lookupRelays), searchRelays: relayList(v.searchRelays),
    privateRelays: relayList(v.privateRelays), blockedRelays: relayList(v.blockedRelays),
    authors: list(v.authors, isHash), curators: list(v.curators, isHash),
    crates: list(v.crates, c => {
      if (c.length > 2048) return false;
      const { kind, identifier } = address(c);
      return kind === kinds.crate && !!identifier;
    }),
    maxRelays: bound(v.maxRelays, 500), timeoutMs: bound(v.timeoutMs, 600_000), maxAuthors: bound(v.maxAuthors, 10_000),
    maxEventsPerRequest: bound(v.maxEventsPerRequest, 100_000),
    waveformSource: v.waveformSource,
    allowPrivateHints: v.allowPrivateHints, giveBack: v.giveBack,
    transports: list(v.transports, t => transports.some(name => name === t)),
    skipPrompts: list(v.skipPrompts, t => promptTypes.some(name => name === t)),
  };
  for (const field of Object.values(valid)) if (Array.isArray(field)) Object.freeze(field);
  return Object.freeze(valid);
}

export type SettingsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function restore(stored: string | null | undefined): NostrSettings {
  if (!stored) return validateSettings({});
  let record: unknown;
  try { record = JSON.parse(stored); } catch { return validateSettings({}); }
  check(isRecord(record) && record.version === 1, 'Unsupported settings version');
  try { return validateSettings(record.values); } catch { return validateSettings({}); }
}

/** A storage write commits before subscribers see the change. Supply a local storage adapter to persist. */
export class Settings {
  readonly pubkey: string;
  readonly changes$: Observable<NostrSettings>;
  private readonly storage?: SettingsStorage;
  private readonly key: string;
  private readonly state: BehaviorSubject<NostrSettings>;
  private promptRevision = 0;

  constructor(pubkey: string, storage?: SettingsStorage) {
    check(isHash(pubkey), 'Invalid settings owner');
    this.pubkey = pubkey;
    this.storage = storage;
    this.key = 'wubl:nostr:settings:' + pubkey;
    this.state = new BehaviorSubject(restore(storage?.getItem(this.key)));
    this.changes$ = this.state.asObservable();
  }

  get current(): NostrSettings { return this.state.value; }

  private commit(patch: Partial<NostrSettings>, editedPrompts: boolean) {
    const next = validateSettings({ ...this.current, ...patch });
    this.storage?.setItem(this.key, JSON.stringify({ version: 1, values: next }));
    if (editedPrompts) this.promptRevision++;
    this.state.next(next);
  }

  update(patch: Partial<NostrSettings>) {
    this.commit(patch, patch.skipPrompts !== undefined);
  }

  setSkip(types: readonly PromptType[], skip: boolean) {
    const current = this.current.skipPrompts;
    this.update({ skipPrompts: skip ? [...current, ...types] : current.filter(k => !types.includes(k)) });
  }

  /** Merge parallel approvals but never overwrite an explicit edit made during review. */
  pendingSkip(type: PromptType) {
    const revision = this.promptRevision;
    return () => {
      if (revision !== this.promptRevision) return false;
      this.commit({ skipPrompts: [...this.current.skipPrompts, type] }, false);
      return true;
    };
  }

  reset() {
    this.storage?.removeItem(this.key);
    this.promptRevision++;
    this.state.next(validateSettings({}));
  }
}
