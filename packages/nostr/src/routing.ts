import type { ProfilePointer } from 'applesauce-core/helpers';
import { groupRoutes, selectRelays, type Healthy } from './outbox.ts';
import { relays } from './directory.ts';
import {
  held_slots, keep_bootstrap, lookup_kind, private_coordinate, private_host, private_kind, relay_access, RelayAccess,
} from './generated/community.js';
import { address, check, distinct, isHash, kinds, values, type Filter, type NostrEvent } from './wire.ts';
import { batches, byCoordinate, type Query } from './queries.ts';
import type { NostrSettings } from './settings.ts';
import type { ParsedEvent } from './parse.ts';
import type { Catalog } from './catalog.ts';

export type Source = 'global' | 'following' | 'network' | 'curated';
export type Lookup = (filters: Filter[]) => ParsedEvent[];

// Only the kind and colon cross into Wasm, even for long opaque identifiers.
const privateCoordinate = (value: string) => private_coordinate(value.slice(0, 6));

/** Deleting or linking a private event reveals its address or id. Keep those references on the same relays. */
export function privatePublication(event: NostrEvent) {
  return private_kind(event.kind) || event.tags.some(([name, value]) => !!value &&
    ((name === 'a' || name === 'A' || name === 'q') ? privateCoordinate(value)
      : event.kind === kinds.deletion && name === 'k' && private_kind(Number(value))));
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
    const endorsed = new Map<string, number>();
    for (const { data } of follows([...authors])) if (data.family === 'follows') {
      for (const pk of data.authors) if (pk !== owner) endorsed.set(pk, (endorsed.get(pk) ?? 0) + 1);
    }
    // The cap keeps the people most of your follows vouch for, not whoever's list arrived first.
    for (const [pk, n] of [...endorsed].sort((a, b) => b[1] - a[1])) {
      if (authors.size >= max && !authors.has(pk)) continue;
      authors.add(pk);
      const prior = score.get(pk) ?? 0;
      if (prior < 0.7) score.set(pk, Math.min(0.7, prior + 0.2 * n));
    }
  }
  return { authors, trust: (pk: string) => score.get(pk) ?? 0 };
}

export function trustFor(catalog: Catalog, owner: string | undefined, settings: NostrSettings) {
  return trustGraph(filters => catalog.query(filters), owner, settings, 2).trust;
}

/** Locally configured ws, LAN and loopback endpoints are deliberate. Indirect hints require a separate opt-in. */
export function relayPolicy(settings: NostrSettings, max = settings.maxRelays) {
  const allowed = new Set(relays([...settings.relays, ...settings.lookupRelays, ...settings.searchRelays, ...settings.privateRelays]));
  const blocked = new Set(relays(settings.blockedRelays));
  return (urls: Iterable<string>) => relays(urls).filter(url => {
    const access = relay_access(blocked.has(url), allowed.has(url), settings.allowPrivateHints);
    return access === RelayAccess.Allowed || (access === RelayAccess.PublicOnly && !private_host(new URL(url).hostname));
  }).slice(0, max);
}

/** `maxRelays` limits connections, not whose relays we know about. This only bounds one person's (untrusted) list. */
export const maxListed = 20;

function directory(lookup: Lookup, pubkeys: string[], settings: NostrSettings) {
  const policy = relayPolicy(settings, maxListed);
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
    if (private_kind(kind)) continue;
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
  /** The first group: relays a live feed stays on. */
  routes: Map<string, Filter[]>;
  /** Everyone this read is about, with their own write relays, for the groups after the first. */
  people: ProfilePointer[];
  scoped: Filter[];
  /** Configured relays this read depends on. They are asked again after a failure and never dropped as unhealthy. */
  base: string[];
  trust: (pk: string) => number;
  includes: (entry: ParsedEvent) => boolean;
}

/** People's public lists, also asked for on the lookup relays (applesauce's `lookupRelays`), which index them for everyone. */
export function lookupFilters(filters: Filter[]): Filter[] {
  return filters.flatMap(f => {
    const wanted = f.authors?.length ? f.kinds?.filter(lookup_kind) ?? [] : [];
    return wanted.length ? [{ ...f, kinds: wanted }] : [];
  });
}

/** Re-evaluated as verified directory events arrive. Every author is also queried on bootstrap relays while slots last. */
export function planReads(query: Query, sources: Source[], settings: NostrSettings, owner: string | undefined, lookup: Lookup,
  healthy: Healthy = urls => urls, open?: ReadonlySet<string>): ReadPlan {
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
  if (query.private || query.filters.some(f => f.kinds?.some(private_kind) || f['#a']?.some(privateCoordinate)
    || f['#A']?.some(privateCoordinate) || f['#q']?.some(privateCoordinate))) {
    check(owner && query.filters.every(f => f.authors?.length === 1 && f.authors[0] === owner), 'Private queries must select the owner');
    route(settings.privateRelays, query.filters);
    return { filters: query.filters, routes, people: [], scoped: [], base: [...routes.keys()], trust: pk => Number(pk === owner), includes: () => true };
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
    return { filters, routes, people: [], scoped: [], base: [...routes.keys()], trust: graph.trust, includes };
  }
  const outboxFilters = combined ? [...query.filters, ...scoped] : filters;
  const authorFilters = outboxFilters.filter(f => f.authors?.length);
  const authors = distinct(authorFilters.flatMap(f => f.authors!)).slice(0, settings.maxAuthors);
  // Browsing everyone includes your own write relays: that is where your publishes go.
  const self = global && owner && query.filters.some(f => !f.authors && !f.ids) ? [owner] : [];
  // You first: `directory` reads at most `maxAuthors` lists, and a big follow graph fills them all.
  const lists = directory(lookup, [...self, ...query.inboxes ?? [], ...authors], settings);
  const base = policy([...set, ...settings.relays]);
  const people: ProfilePointer[] = authors.map(pubkey => ({ pubkey, relays: lists.get(pubkey)?.write ?? [] }));
  route([...query.hints ?? [], ...(query.inboxes ?? []).flatMap(pk => lists.get(pk)?.read ?? [])], filters);
  // The bootstrap relays come first, so learned outboxes cannot crowd them out: they hold the firehose, and for named
  // people whatever their own relays lack. Only a limit too small for both gives the slots to outboxes.
  const keep = keep_bootstrap(combined, self.length > 0, settings.maxRelays, base.length);
  if (keep) route([...base, ...self.flatMap(pk => lists.get(pk)?.write ?? [])], filters);
  const full = new Set(routes.keys());
  route(settings.lookupRelays, lookupFilters(filters));
  // A relay that already carries all the filters would only receive a narrower duplicate.
  const usable = people.map(p => ({ ...p, relays: healthy(p.relays!).filter(url => !keep || !full.has(url)) }));
  const slots = settings.maxRelays - routes.size;
  const fallbacks = keep ? [] : base;
  let first = groupRoutes(usable, authorFilters, slots, { fallbacks, open });
  const held = new Set([...first.values()].flat().flatMap(f => f.authors!));
  // More people than one group can hold: cover each person once, and keep a
  // quarter of the slots moving through everyone else's relays.
  const stay = held_slots(slots, usable.some(p => p.relays.length && !held.has(p.pubkey)));
  if (stay < slots) first = groupRoutes(usable, authorFilters, stay, { fallbacks, open, perUser: 1 });
  for (const [url, fs] of first) route([url], fs);
  if (!keep && usable.every(p => !p.relays.length || held.has(p.pubkey))) route(base, filters);
  return { filters, routes, people, scoped: authorFilters, base: [...new Set([...full, ...base])], trust: graph.trust, includes };
}

/** Which authors' own relays to ask for their lists: the owner's first, then the relays that cover the most people. */
export function listRelays(lists: ProfilePointer[], owner: string | undefined, maxConnections: number): ProfilePointer[] {
  const first = lists.filter(p => p.pubkey === owner), rest = lists.filter(p => p.pubkey !== owner);
  const left = maxConnections - new Set(first.flatMap(p => p.relays ?? [])).size;
  return [...first, ...left > 0 ? selectRelays(rest, left) : []];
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
