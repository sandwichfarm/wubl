import { compileFilter, decodeAddressPointer, decodeEventPointer, isAddressableKind } from 'applesauce-core/helpers';
import { facetsOf, type Marker } from './metadata.ts';
import { address, check, distinct, isHash, isUInt, itemKinds, kinds, limit, tags, type Filter } from './wire.ts';
import type { ParsedEvent } from './parse.ts';
import { moduleId, modulePublicationKinds, webKinds, webProtocol, type WebProtocol } from './module-publication.ts';
import type { Role } from './items.ts';
import { in_window, private_kind } from './generated/community.js';

export interface Query {
  filters: Filter[];
  /** A local AND or semantic check in addition to the relay filters. */
  accept?: (entry: ParsedEvent) => boolean;
  hints?: string[];
  /** Route interactions through these authors' read relays. */
  inboxes?: string[];
  /** Private pulls never spill over to public fallbacks. */
  private?: boolean;
}

export function batches<T>(input: readonly T[], size: number = limit.batch): T[][] {
  check(isUInt(size) && size > 0, 'Invalid batch size');
  const groups: T[][] = [];
  for (let i = 0; i < input.length; i += size) groups.push(input.slice(i, i + size));
  return groups;
}

export interface Browse {
  kinds?: number[];
  authors?: string[];
  topics?: string[];
  /** AND across groups, OR within a group. First group wins ties on selectivity. */
  facets?: (string | string[])[];
  bpm?: [number, number];
  text?: string;
  since?: number;
  until?: number;
  limit?: number;
}

export function browse(input: Browse = {}): Query {
  const groups = (input.facets ?? []).map(f => distinct(typeof f === 'string' ? [f] : f));
  if (input.bpm) {
    const [min, max] = input.bpm;
    check(isUInt(min) && isUInt(max) && min <= max && max - min < 50, 'Expected a range of up to 50 tempos');
    groups.push(Array.from({ length: max - min + 1 }, (_, i) => 'bpm:' + (min + i)));
  }
  check(groups.every(g => g.length && g.length <= limit.batch), 'Invalid facet group');
  const filter: Filter = { kinds: input.kinds ?? distinct([...itemKinds, ...modulePublicationKinds]), limit: input.limit ?? 100 };
  if (input.topics) filter['#t'] = input.topics;
  if (groups.length) filter['#l'] = groups.reduce((a, b) => a.length <= b.length ? a : b);
  if (input.since !== undefined) filter.since = input.since;
  if (input.until !== undefined) filter.until = input.until;
  if (input.text?.trim()) filter.search = input.text.trim();
  // Other apps publish far more manifests than anyone publishes wubl items, and a relay applies `limit` before we can
  // tell them apart. Ask for ours by topic, in a filter of their own, so they cannot use up everyone else's page.
  const files = filter.kinds!.filter(k => modulePublicationKinds.includes(k));
  const listed = filter.kinds!.filter(k => !files.includes(k));
  const filters = listed.length === filter.kinds!.length || input.topics ? [filter]
    : [...listed.length ? [{ ...filter, kinds: listed }] : [], { ...filter, kinds: files, '#t': ['wubl'] }];
  return {
    filters: input.authors ? batches(distinct(input.authors)).flatMap(authors => filters.map(f => ({ ...f, authors }))) : filters,
    accept: ({ event }) => {
      const labels = facetsOf(event);
      return groups.every(or => or.some(l => labels.includes(l)));
    },
  };
}

export function modules(role?: Role): Query {
  if (!role) return { filters: [{ kinds: [kinds.module, ...modulePublicationKinds], '#t': ['wubl'], limit: 100 }] };
  return {
    filters: [{ kinds: [kinds.module], '#l': ['role:' + role], limit: 100 },
      { kinds: [...modulePublicationKinds], '#t': ['wubl-' + role], limit: 100 }],
    accept: ({ data }) => (data.family === 'item' || data.family === 'manifest') && data.role === role,
  };
}

export function presetsFor(...modules: string[]): Query {
  const external = modules.filter(m => m.startsWith('wubl:'));
  const published = modules.filter(m => !m.startsWith('wubl:'));
  for (const m of external) check(moduleId.test(m), 'Invalid module id');
  for (const m of published) check([33570, 35129].includes(address(m).kind), 'Not a published module');
  return {
    filters: [...batches(external).map(ids => ({ kinds: [kinds.preset], '#i': ids })),
      ...batches(published).map(ids => ({ kinds: [kinds.preset], '#a': ids }))],
    accept: ({ data }) => data.family === 'item' && (data.external.some(m => external.includes(m))
      || data.links.some(l => l.marker === 'module' && published.includes(l.target))),
  };
}

export function related(target: string, markers?: Marker[]): Query {
  address(target);
  return {
    filters: [{ kinds: itemKinds, '#a': [target], limit: 200 }],
    accept: ({ data }) => !markers || ('links' in data &&
      data.links.some(l => l.target === target && l.marker && markers.includes(l.marker))),
  };
}

/** NIP-34 metadata only. Looking up source never clones, builds, or executes a module. */
export function repositoryContext(repository: string): Query {
  const { pubkey, kind, identifier } = address(repository);
  check(kind === kinds.repository && identifier, 'Expected a repository coordinate');
  return { filters: [
    { authors: [pubkey], kinds: [kinds.repository, kinds.state], '#d': [identifier] },
    { kinds: [kinds.patch, kinds.pullRequest, kinds.module, kinds.manifest], '#a': [repository], limit: 200 },
  ], inboxes: [pubkey] };
}

export function forkFamily(commit: string): Query {
  check(/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit), 'Invalid git commit id');
  return {
    filters: [{ kinds: [kinds.repository, kinds.module], '#r': [commit], limit: 200 }],
    accept: ({ event }) => tags(event, 'r').some(t => t[1] === commit && t[2] === 'euc'),
  };
}

export function handlersFor(kind: number, protocol: WebProtocol = 'napplet'): Query {
  check(isUInt(kind) && kind <= 65535, 'Invalid kind');
  return { filters: [
    { kinds: [kinds.handler], '#k': [String(kind)], limit: 100 },
    { kinds: [kinds.recommendation], '#d': [String(kind)], limit: 100 },
  ], accept: ({ event }) => event.kind === kinds.recommendation || !webKinds.includes(kind) || webProtocol(event) === protocol };
}

export function byReleaseId(rid: string, expected?: string): Query {
  check(/^[0-9a-f]{12}$/.test(rid), 'Invalid release id');
  return {
    filters: [{ kinds: itemKinds, '#l': ['rid:' + rid] }],
    accept: ({ key, data }) => (!expected || key === expected) && 'rid' in data && data.rid === rid,
  };
}
export function byHash(hashes: string[], availability = false): Query {
  check(hashes.every(isHash), 'Invalid hash');
  return {
    filters: batches(distinct(hashes)).map(xs => ({ kinds: availability ? [kinds.availability] : itemKinds, '#x': xs })),
    accept: ({ data }) => 'hashes' in data && data.hashes.some(x => hashes.includes(x)),
  };
}

export function byCoordinate(key: string): Query {
  const { pubkey, kind, identifier } = address(key);
  const filter: Filter = { authors: [pubkey], kinds: [kind], limit: 1 };
  if (isAddressableKind(kind)) filter['#d'] = [identifier];
  return { filters: [filter], accept: p => p.key === key, private: private_kind(kind) };
}
export function byPointer(pointer: string): Query {
  const text = pointer.replace(/^nostr:(?:\/\/)?/i, '');
  const a = decodeAddressPointer(text);
  if (a) return { ...byCoordinate([a.kind, a.pubkey, a.identifier].join(':')), hints: a.relays };
  const e = decodeEventPointer(text);
  check(e && isHash(e.id), 'Invalid NIP-19 pointer');
  return { filters: [{ ids: [e.id], ...(e.author ? { authors: [e.author] } : {}), ...(e.kind !== undefined ? { kinds: [e.kind] } : {}) }],
    hints: e.relays, private: private_kind(e.kind ?? -1) };
}

export function availabilityFor(target: ParsedEvent, reader?: string): Query {
  const { key, data, event } = target;
  const filters = byHash('hashes' in data ? data.hashes : [], true).filters;
  filters.push({ kinds: [kinds.availability], '#a': [key] },
    { kinds: [kinds.servers], authors: distinct(reader ? [reader, event.pubkey] : [event.pubkey]) });
  return { filters, inboxes: [event.pubkey] };
}

export function contextFor(target: ParsedEvent, hints: string[] = []): Query {
  return contextForMany([target], hints);
}

/** One page of metadata uses shared tag filters instead of a separate REQ per visible item. */
export function contextForMany(targets: readonly ParsedEvent[], hints: string[] = []): Query {
  const ids = distinct(targets.map(p => p.event.id));
  const keys = distinct(targets.filter(p => p.event.id !== p.key).map(p => p.key));
  const hashes = distinct(targets.flatMap(p => 'hashes' in p.data ? p.data.hashes : []));
  const interactions = [kinds.reaction, kinds.repost, kinds.receipt, kinds.label, kinds.deletion, kinds.crate, kinds.bookmarks];
  const cap = Math.min(1000, 250 * targets.length);
  const filters: Filter[] = [];
  for (const group of batches(ids)) filters.push(
    { kinds: [...interactions, kinds.report, kinds.comment], '#e': group, limit: cap },
    { kinds: [kinds.comment], '#E': group, limit: cap });
  for (const group of batches([...keys, ...ids]))
    filters.push({ kinds: [kinds.quote], '#q': group, limit: Math.min(1000, 100 * targets.length) });
  for (const group of batches(keys)) filters.push(
    { kinds: [...interactions, kinds.comment], '#a': group, limit: cap },
    { kinds: [kinds.comment], '#A': group, limit: cap });
  for (const xs of batches(hashes)) filters.push({ kinds: [kinds.report], '#x': xs });
  return { filters, hints, inboxes: distinct(targets.map(p => p.event.pubkey)) };
}

export function authorInfo(authors: string[]): Query {
  return { filters: batches(distinct(authors)).map(authors => ({
    kinds: [kinds.profile, kinds.relays, kinds.servers, kinds.storage], authors,
  })) };
}

export function externalContext(id: string): Query {
  check(moduleId.test(id), 'Invalid module id');
  return { filters: [{ kinds: [kinds.comment], '#I': [id] }, { kinds: [kinds.externalReaction], '#i': [id] }] };
}

export function validateFilters(filters: Filter[]) {
  for (const filter of filters) {
    for (const [k, v] of Object.entries(filter)) {
      if (['since', 'until', 'limit'].includes(k)) check(isUInt(v), 'Invalid filter number');
      else if (k === 'search') check(typeof v === 'string' && v.trim() && v.length <= 512, 'Invalid search');
      else {
        check(Array.isArray(v) && v.length > 0, 'Empty filter values');
        if (k === 'kinds') check(v.every(n => isUInt(n) && n <= 65535), 'Invalid kind');
        else if (k === 'ids' || k === 'authors') check(v.every(isHash), 'Invalid filter id');
        else check(/^#[a-zA-Z]$/.test(k) && v.every(x => typeof x === 'string'), 'Expected an indexed single-letter tag');
      }
    }
  }
}

/** Preserve an explicit until=0, which v7 treats as absent. Search semantics belong to each relay or cache. */
export function structuralFilter({ since, until, ...filter }: Filter) {
  const match = compileFilter(filter);
  if (since === undefined && until === undefined) return match;
  return (event: ParsedEvent['event']) => in_window(event.created_at, since, until) && match(event);
}

export function matcher(query: Query) {
  validateFilters(query.filters);
  const matches = query.filters.map(structuralFilter);
  return (entry: ParsedEvent) => matches.some(match => match(entry.event)) && (!query.accept || query.accept(entry));
}

export function relayHints(target: ParsedEvent) {
  return ['a', 'e', 'p'].flatMap(k => tags(target.event, k).flatMap(t => t[2] ? [t[2]] : []));
}
