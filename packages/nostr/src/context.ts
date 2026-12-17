import type { ParsedEvent } from './parse.ts';
import { matchesDiscussion } from './social.ts';
import { kinds } from './wire.ts';

type Trust = (pubkey: string) => number;
type Target = ParsedEvent | string;

/** Recheck the intended target locally after a relay matches any single-letter tag. */
export function matchesContext(target: Target, { data }: ParsedEvent): boolean {
  if (typeof target === 'string') {
    return data.family === 'social' && ((data.type === 'comment' && matchesDiscussion(target, data))
      || (data.type === 'externalReaction' && data.key === target));
  }
  const { event, key } = target;
  const refers = (ref: string) => ref === key || ref === event.id;
  const hashes = 'hashes' in target.data ? target.data.hashes : [];
  if (data.family === 'item' || data.family === 'release') return data.links.some(l => refers(l.target));
  if (data.family === 'availability') return !data.withdrawn && data.hashes.some(x => hashes.includes(x));
  if (data.family !== 'social') return false;
  switch (data.type) {
    case 'reaction': case 'repost':
      return data.id === event.id && (!data.key || data.key === key)
        && (!data.author || data.author === event.pubkey) && (data.kind === undefined || data.kind === event.kind);
    case 'receipt': {
      const splits = 'splits' in target.data ? target.data.splits : [];
      return (!!data.key || !!data.id) && (!data.key || data.key === key) && (!data.id || data.id === event.id)
        && (data.kind === undefined || data.kind === event.kind)
        && (data.recipient === event.pubkey || splits.some(s => s.pubkey === data.recipient));
    }
    case 'comment': return matchesDiscussion(event, data);
    case 'report':
      return (data.ids.includes(event.id) && data.author === event.pubkey) || data.hashes.some(x => hashes.includes(x));
    case 'label': case 'quote': case 'bookmarks': case 'crate':
      return data.items.some(refers);
    default: return false;
  }
}

function newer(entry: ParsedEvent, prior?: ParsedEvent) {
  return !prior || entry.event.created_at > prior.event.created_at
    || (entry.event.created_at === prior.event.created_at && entry.event.id < prior.event.id);
}

function group<K, V>(map: Map<K, V[]>, key: K, value: V) {
  if (!map.has(key)) map.set(key, []);
  map.get(key)!.push(value);
}

/**
 * Summarize the current verified catalogue or feed snapshot. The caller removes deleted/expired
 * rows as those changes arrive. Scores annotate the results without changing arrival order.
 */
export function summarizeContext(target: Target, metadata: Iterable<ParsedEvent>, trust: Trust = () => 0) {
  const latest = new Map<string, ParsedEvent>();
  for (const entry of metadata) if (newer(entry, latest.get(entry.key))) latest.set(entry.key, entry);

  const comments: ParsedEvent[] = [], quotes: ParsedEvent[] = [], reports: ParsedEvent[] = [];
  const related: ParsedEvent[] = [], availability: ParsedEvent[] = [], curation: ParsedEvent[] = [];
  const replies = new Map<string, ParsedEvent[]>();
  const reactions = new Map<string, ParsedEvent>(), reposts = new Map<string, ParsedEvent>();
  const labels = new Map<string, Set<string>>();
  const receiptClaims: ParsedEvent[] = [];
  const trusted = (entry: ParsedEvent) => trust(entry.event.pubkey) >= 0.75;
  for (const entry of latest.values()) {
    if (!matchesContext(target, entry)) continue;
    const { data, event } = entry;
    if (data.family === 'availability') availability.push(entry);
    else if (data.family === 'social') {
      switch (data.type) {
        case 'reaction': case 'externalReaction': case 'repost': {
          const authors = data.type === 'repost' ? reposts : reactions;
          if (newer(entry, authors.get(event.pubkey))) authors.set(event.pubkey, entry);
          break;
        }
        case 'comment': {
          const parent = latest.get(data.parent.key);
          if (data.parent.kind === kinds.comment && parent && (parent.event.pubkey !== data.parent.author
            || parent.event.kind !== kinds.comment || !matchesContext(target, parent))) break;
          comments.push(entry);
          if (data.parent.kind === kinds.comment) group(replies, data.parent.key, entry);
          break;
        }
        case 'quote': quotes.push(entry); break;
        case 'report': reports.push(entry); break;
        case 'receipt': receiptClaims.push(entry); break;
        case 'crate': case 'bookmarks': curation.push(entry); break;
        case 'label':
          for (const facet of data.facets) {
            if (!labels.has(facet)) labels.set(facet, new Set());
            labels.get(facet)!.add(event.pubkey);
          }
          break;
      }
    } else related.push(entry);
  }

  const reactionCounts = new Map<string, number>();
  for (const { event } of reactions.values()) {
    const symbol = event.content || '+';
    reactionCounts.set(symbol, (reactionCounts.get(symbol) ?? 0) + 1);
  }
  const endorsements = Array.from(labels, ([facet, authors]) => {
    const trustedAuthors = [...authors].filter(pubkey => trust(pubkey) >= 0.75);
    return { facet, authors: [...authors], trustedAuthors, weight: trustedAuthors.reduce((n, a) => n + trust(a), 0) };
  });
  return {
    reactions: [...reactions.values()], reactionCounts, reposts: [...reposts.values()], comments, replies, quotes,
    reports, trustedReports: reports.filter(trusted), endorsements, receiptClaims, curation, related, availability,
  };
}
