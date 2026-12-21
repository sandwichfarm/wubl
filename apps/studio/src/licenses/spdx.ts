/**
 * Every licence SPDX lists, for the picker's search. spdx.json is ~80 KB, so it is loaded the first time someone
 * searches, not with the studio.
 */
import { ccTerms, SHORTLIST, type License } from './catalogue.ts';

let all: Promise<readonly License[]> | undefined;

/** The shortlist, then every other SPDX licence (by id). */
export function everyLicense(): Promise<readonly License[]> {
  return all ??= import('./spdx.json').then(({ default: data }) => {
    const short = new Set(SHORTLIST.map((l) => l.id));
    const rest = (data.licenses as [string, string, string][]).filter(([id]) => !short.has(id))
      .map(([id, name, url]): License => ({ id, short: id, name, url, group: 'spdx', ...(ccTerms(id) ? { terms: ccTerms(id) } : {}) }));
    return [...SHORTLIST, ...rest];
  });
}

/** Licences whose id or name holds every word of `query` (any order, any case), the shortlist first. */
export function searchLicenses(list: readonly License[], query: string, limit = 80): License[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (l: License) => { const s = `${l.id} ${l.short} ${l.name}`.toLowerCase(); return words.every((w) => s.includes(w)); };
  return list.filter(hit).slice(0, limit);
}
