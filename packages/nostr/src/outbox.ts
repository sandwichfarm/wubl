import {
  createFilterMap, createOutboxMap, selectOptimalRelays, setFallbackRelays, type ProfilePointer,
} from 'applesauce-core/helpers';
import type { Filter } from './wire.ts';

/** As in the applesauce outbox examples: at most four relays per person in one selection. */
export const maxRelaysPerUser = 4;
/** One answer can be a relay that missed a publish. Two of a person's relays make an empty answer believable. */
const enough = 2;

export type Healthy = (relays: string[]) => string[];
export type Routes = Map<string, Filter[]>;

/** applesauce's pipeline for one group: pointers → fallbacks → optimal relays → outbox map → filter map. */
export function groupRoutes(pointers: ProfilePointer[], filters: Filter[], maxConnections: number,
  { fallbacks = [], open, perUser = maxRelaysPerUser }: { fallbacks?: string[]; open?: ReadonlySet<string>; perUser?: number } = {}): Routes {
  const routes: Routes = new Map();
  if (maxConnections <= 0 || !pointers.length) return routes;
  const selection = selectOptimalRelays(setFallbackRelays(pointers, fallbacks), { maxConnections, maxRelaysPerUser: perUser,
    // A tie goes to a relay that is already open, so a late relay list does not shuffle live connections.
    ...(open ? { score: (relay: string, coverage: number) => coverage + (open.has(relay) ? 1e-6 : 0) } : {}) });
  const outboxes = createOutboxMap(selection);
  for (const { authors, ...filter } of filters) {
    const wanted = new Set(authors);
    for (const [url, scoped] of Object.entries(createFilterMap(outboxes, filter))) {
      const mine = (scoped as Filter).authors!.filter(pk => wanted.has(pk));
      if (!mine.length) continue;
      if (!routes.has(url)) routes.set(url, []);
      routes.get(url)!.push({ ...filter, authors: mine });
    }
  }
  return routes;
}

/** Who has been read where. Each call to `next` shifts to the best group for the people not yet reached. */
export class Rotation {
  private readonly asked = new Map<string, Set<string>>();
  private readonly answers = new Map<string, Set<string>>();
  private readonly released = new Map<string, Set<string>>();

  private mark(map: Map<string, Set<string>>, authors: Iterable<string>, relay: string) {
    for (const pk of authors) {
      if (!map.has(pk)) map.set(pk, new Set());
      map.get(pk)!.add(relay);
    }
  }
  ask(relay: string, pubkeys: Iterable<string>) { this.mark(this.asked, pubkeys, relay); }
  answer(relay: string, pubkeys: Iterable<string>) { this.mark(this.answers, pubkeys, relay); }
  /** A dropped connection says nothing about the people waiting behind it. Each gets one more try at that relay. */
  release(relay: string, pubkeys: Iterable<string>) {
    for (const pk of pubkeys) {
      if (this.released.get(pk)?.has(relay)) continue;
      this.mark(this.released, [pk], relay);
      this.asked.get(pk)?.delete(relay);
    }
  }
  /** Answers that count. A bootstrap relay having nothing says little about someone who publishes elsewhere. */
  private count({ pubkey, relays }: ProfilePointer) {
    const answers = this.answers.get(pubkey);
    return !answers ? 0 : relays?.length ? relays.filter(r => answers.has(r)).length : answers.size;
  }
  reached(person: ProfilePointer) { return this.count(person) > 0; }

  /** Start over for these people, so a live feed keeps visiting relays it has no slot to stay on. */
  forget(pubkeys: Iterable<string>) {
    for (const pk of pubkeys) { this.asked.delete(pk); this.answers.delete(pk); this.released.delete(pk); }
  }

  next(pointers: ProfilePointer[], filters: Filter[], slots: number, fallbacks: string[], healthy: Healthy, busy: ReadonlySet<string>): Routes {
    const open = (relays: string[], pk: string) => relays.filter(r => !this.asked.get(pk)?.has(r));
    const left = pointers.map(p => {
      const count = this.count(p), own = p.relays ?? [];
      let relays = open(healthy(own), p.pubkey);
      // Nobody is given up on because their only relay just dropped a connection: try it before calling them unread.
      if (!relays.length && !count) relays = open(own, p.pubkey);
      if (!relays.length && !count) relays = open(fallbacks, p.pubkey);
      return { pubkey: p.pubkey, relays, count };
    }).filter(p => p.relays.length);
    const unread = left.filter(p => !p.count);
    const group = unread.length ? unread : left.filter(p => p.count < enough);
    // A relay that is already open costs no slot, so whoever can be read there is.
    const here = group.flatMap(p => { const relays = p.relays.filter(r => busy.has(r)); return relays.length ? [{ ...p, relays }] : []; });
    const there = group.filter(p => !p.relays.some(r => busy.has(r)));
    // One relay each: a person's second relay would compete for slots with people nobody has read yet.
    return new Map([...groupRoutes(here, filters, busy.size, { perUser: 1 }), ...groupRoutes(there, filters, slots, { perUser: 1 })]);
  }
}
