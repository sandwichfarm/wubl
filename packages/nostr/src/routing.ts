import { groupPubkeysByRelay, selectOptimalRelays } from 'applesauce-core/helpers';
import { relays } from './directory.ts';
import { isPrivateHost } from './preferences.ts';
import { address, check, distinct, isHash, kinds, values, type Filter, type NostrEvent } from './wire.ts';
import { batches, byCoordinate, type Query } from './queries.ts';
import type { NostrSettings } from './settings.ts';
import type { ParsedEvent } from './parse.ts';
import type { Catalog } from './catalog.ts';

export type Source = 'global' | 'following' | 'network' | 'curated';
export type Lookup = (filters: Filter[]) => ParsedEvent[];

const privateKind = (kind: number) => kind === kinds.draft || kind === kinds.preferences;
const privateCoordinate = (value: string) => value.startsWith(kinds.draft + ':') || value.startsWith(kinds.preferences + ':');

/** Deleting or linking a private event reveals its address or id. Keep those references on the same relays. */
export function privatePublication(event: NostrEvent) {
  return privateKind(event.kind) || ['a', 'A', 'q'].some(t => values(event, t).some(privateCoordinate))
    || (event.kind === kinds.deletion && values(event, 'k').some(v => privateKind(Number(v))));
}

function trustGraph(lookup: Lookup, owner: string | undefined, settings: NostrSettings, depth: number) {
  const score = new Map<string, number>();
  const authors = new Set<string>();
  const max = settings.maxAuthors;
  if (owner) score.set(owner, 1);
  for (const curator of settings.curators) if (!score.has(curator)) score.set(curator, 0.9);
  const follows = (pubkeys: string[]) => lookup(batches(pubkeys).map(authors =>
    ({ kinds: [kinds.follows], authors, limit: authors.length })));
  if (owner && depth) {
    for (const entry of follows([owner])) if (entry.data.family === 'follows') {
      for (const pk of entry.data.authors) {
        if (authors.size >= max) break;
        if (pk !== owner) authors.add(pk);
        if (!score.has(pk)) score.set(pk, 0.8);
      }
    }
  }
  if (depth > 1 && authors.size < max) {
    // At most two hops. Count each direct endorser once. Indirect endorsements alone cannot trigger warnings.
    for (const { data } of follows([...authors])) if (data.family === 'follows') {
      for (const pk of data.authors) {
        if (pk === owner || (authors.size >= max && !authors.has(pk))) continue;
        authors.add(pk);
        const prior = score.get(pk) ?? 0;
        if (prior < 0.7) score.set(pk, Math.min(0.7, prior + 0.2));
      }
    }
  }
  return { authors, trust: (pk: string) => score.get(pk) ?? 0 };
}

export function trustFor(catalog: Catalog, owner: string | undefined, settings: NostrSettings) {
  return trustGraph(filters => catalog.query(filters), owner, settings, 2).trust;
}

/** Locally configured ws, LAN and loopback endpoints are deliberate. Indirect hints require a separate opt-in. */
export function relayPolicy(settings: NostrSettings) {
  const allowed = new Set(relays([...settings.relays, ...settings.searchRelays, ...settings.privateRelays]));
  const blocked = new Set(relays(settings.blockedRelays));
  return (urls: Iterable<string>) => relays(urls).filter(url => !blocked.has(url)
    && (allowed.has(url) || settings.allowPrivateHints || !isPrivateHost(new URL(url).hostname))).slice(0, settings.maxRelays);
}

function directory(lookup: Lookup, pubkeys: string[], settings: NostrSettings) {
  const policy = relayPolicy(settings);
  const lists = new Map<string, { read: string[]; write: string[] }>();
  const results = lookup(batches(distinct(pubkeys).slice(0, settings.maxAuthors)).map(authors =>
    ({ kinds: [kinds.relays], authors, limit: authors.length })));
  for (const { event, data } of results) if (data.family === 'relays')
    lists.set(event.pubkey, { read: policy(data.read), write: policy(data.write) });
  return lists;
}

function authorGroups(filters: Filter[], authors: Set<string>) {
  const all = [...authors];
  return filters.flatMap(f => batches(f.authors ? f.authors.filter(a => authors.has(a)) : all)
    .map(group => ({ ...f, authors: group })));
}

function curated(lookup: Lookup, settings: NostrSettings) {
  const ids = new Set<string>();
  const keys = new Set<string>();
  const filters = settings.crates.slice(0, settings.maxAuthors).flatMap(c => byCoordinate(c).filters);
  for (const authors of batches(settings.curators.slice(0, settings.maxAuthors)))
    filters.push({ kinds: [kinds.crate], authors, '#t': ['wubl'], limit: 50 });
  for (const { data } of lookup(filters)) {
    if (data.family !== 'social' || data.type !== 'crate') continue;
    for (const item of data.items) {
      if (keys.size + ids.size >= settings.maxAuthors) break;
      if (isHash(item)) ids.add(item);
      else keys.add(item);
    }
  }
  const members: Filter[] = batches([...ids]).map(group => ({ ids: group }));
  // Group only within the same author/kind. A cross product can return unrelated coordinates.
  const groups = new Map<string, string[]>();
  for (const key of keys) {
    const { pubkey, kind, identifier } = address(key);
    if (kind === kinds.preferences || kind === kinds.draft) continue;
    const k = [kind, pubkey].join(':');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(identifier);
  }
  for (const [k, ds] of groups) {
    const [kind, pk] = k.split(':');
    for (const d of batches(ds)) members.push({ kinds: [Number(kind)], authors: [pk!], '#d': d });
  }
  return { members, ids, keys };
}

function userSet(lookup: Lookup, owner: string | undefined, search: boolean) {
  if (!owner) return [];
  const e = lookup([search ? { kinds: [kinds.searchRelays], authors: [owner] }
    : { kinds: [kinds.relaySet], authors: [owner], '#d': ['wubl'] }])[0];
  return e?.data.family === (search ? 'searchRelays' : 'relaySet') ? e.data.relays : [];
}

export interface ReadPlan {
  filters: Filter[];
  routes: Map<string, Filter[]>;
  trust: (pk: string) => number;
  includes: (entry: ParsedEvent) => boolean;
}

/** Re-evaluated as verified directory events arrive. Every author is also queried on bootstrap relays. */
export function planReads(query: Query, sources: Source[], settings: NostrSettings, owner: string | undefined, lookup: Lookup): ReadPlan {
  const policy = relayPolicy(settings);
  const routes = new Map<string, Filter[]>();
  const route = (urls: string[], filters: Filter[]) => {
    if (!filters.length) return;
    for (const url of policy(urls)) {
      if (!routes.has(url) && routes.size === settings.maxRelays) break;
      if (!routes.has(url)) routes.set(url, []);
      routes.get(url)!.push(...filters);
    }
  };
  if (query.private || query.filters.some(f => f.kinds?.some(privateKind) || f['#a']?.some(privateCoordinate)
    || f['#A']?.some(privateCoordinate) || f['#q']?.some(privateCoordinate))) {
    check(owner && query.filters.every(f => f.authors?.length === 1 && f.authors[0] === owner), 'Private queries must select the owner');
    route(settings.privateRelays, query.filters);
    return { filters: query.filters, routes, trust: pk => Number(pk === owner), includes: () => true };
  }
  const global = sources.includes('global');
  const graph = trustGraph(lookup, owner, settings, sources.includes('network') ? 2 : 1);
  const curatedSources = sources.includes('curated') ? curated(lookup, settings) : undefined;
  const scope = new Set<string>();
  if (sources.includes('network') || sources.includes('following')) for (const pk of graph.authors) scope.add(pk);
  if (curatedSources) for (const author of settings.authors.slice(0, settings.maxAuthors)) scope.add(author);
  const search = query.filters.find(f => f.search)?.search;
  const members = (curatedSources?.members ?? []).map(f => search ? { ...f, search } : f);
  const scoped = [...authorGroups(query.filters, scope), ...members];
  // GLOBAL reads bootstrap relays, but a followed or curated author may publish only to their own write relays.
  const combined = global && (scope.size > 0 || members.length > 0);
  const filters = global ? [...query.filters, ...members] : scoped;
  const includes = ({ event, key }: ParsedEvent) => !privatePublication(event) &&
    (global || scope.has(event.pubkey) || !!curatedSources?.keys.has(key) || !!curatedSources?.ids.has(event.id));
  const searching = query.filters.some(f => !!f.search);
  const set = userSet(lookup, owner, searching);
  if (searching) {
    route([...settings.searchRelays, ...set], filters);
  } else {
    const outboxFilters = combined ? [...query.filters, ...scoped] : filters;
    const authors = distinct(outboxFilters.flatMap(f => f.authors ?? [])).slice(0, settings.maxAuthors);
    const lists = directory(lookup, [...query.inboxes ?? [], ...authors], settings);
    const pointers = authors.map(pubkey => ({ pubkey, relays: lists.get(pubkey)?.write ?? [] }));
    const outboxes = groupPubkeysByRelay(selectOptimalRelays(pointers, { maxConnections: settings.maxRelays, maxRelaysPerUser: 4 }));
    route([...query.hints ?? [], ...(query.inboxes ?? []).flatMap(pk => lists.get(pk)?.read ?? [])], filters);
    // Combined reads keep the bootstrap slots first, so learned outboxes cannot crowd out the global firehose.
    if (combined) route([...set, ...settings.relays], filters);
    const full = new Set(routes.keys());
    for (const [url, group] of Object.entries(outboxes)) {
      // A relay that already carries the unscoped filters would only receive a narrower duplicate.
      if (combined && full.has(url)) continue;
      const pubkeys = new Set(group.map(p => p.pubkey));
      route([url], outboxFilters.flatMap(f => {
        const authors = f.authors?.filter(a => pubkeys.has(a));
        return authors?.length ? [{ ...f, authors }] : [];
      }));
    }
    if (!combined) route([...set, ...settings.relays], filters);
  }
  return { filters, routes, trust: graph.trust, includes };
}

export function publicationRelays(event: NostrEvent, settings: NostrSettings, lookup: Lookup): string[] {
  const policy = relayPolicy(settings);
  if (privatePublication(event)) return policy(settings.privateRelays);
  const tagged = distinct([...values(event, 'p'), ...values(event, 'P')].filter(isHash)).slice(0, settings.maxAuthors);
  const lists = directory(lookup, [event.pubkey, ...tagged], settings);
  const self = lists.get(event.pubkey)?.write ?? [];
  const inboxes = tagged.flatMap(pk => lists.get(pk)?.read ?? []);
  return policy([...self, ...inboxes, ...userSet(lookup, event.pubkey, false), ...settings.relays]);
}
