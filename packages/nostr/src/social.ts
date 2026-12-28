import { isReplaceable, naddrEncode, neventEncode } from 'applesauce-core/helpers';
import { parse as parseComment } from 'nostr-tools/nip22';
import { makeZapRequest } from 'nostr-tools/nip57';
import { moduleId, webKinds, webProtocol, type WebProtocol } from './module-publication.ts';
import { facetsOf, linkTag, type Split } from './metadata.ts';
import {
  address, check, coordinate, distinct, hash, InvalidEvent, isHash, isRecord, isUInt, itemTypes,
  kinds, one, relayUrl, tag, tags, uint, unsigned, values, verifyEnvelope, webUrl,
  type NostrEvent, type UnsignedEvent,
} from './wire.ts';

const family = 'social' as const;
const reportTypes = ['nudity', 'malware', 'profanity', 'illegal', 'spam', 'impersonation', 'other'] as const;
export type ReportType = typeof reportTypes[number];

function kindNumber(value: string) {
  const kind = uint(value, 'event kind');
  check(kind <= 65535, 'Invalid event kind');
  return kind;
}
function optional(e: UnsignedEvent, name: string) {
  return tags(e, name).length ? one(e, name) : undefined;
}
function reference(value: string) {
  check(isHash(value) || address(value), 'Invalid reference');
  return value;
}
function itemsOf(e: UnsignedEvent) {
  return e.tags.flatMap(([t, v]) => {
    if (t !== 'a' && t !== 'e') return [];
    check(v && (t === 'a' ? address(v) : isHash(v)), 'Invalid item reference');
    return [v];
  });
}

/** NIP-25 selects the last e and p. Older clients may copy other mentions before them. */
function readTarget(e: UnsignedEvent) {
  const ref = tags(e, 'e').at(-1);
  const id = ref?.[1];
  const hinted = isHash(ref?.[3]) ? ref[3] : undefined;
  const author = tags(e, 'p').at(-1)?.[1] ?? hinted;
  const key = tags(e, 'a').at(-1)?.[1];
  const k = optional(e, 'k');
  const kind = k === undefined ? undefined : kindNumber(k);
  check(isHash(id) && (author === undefined || isHash(author)) && (!hinted || hinted === author), 'Invalid social target');
  if (key !== undefined) {
    const p = address(key);
    check((!author || author === p.pubkey) && (kind === undefined || kind === p.kind), 'Conflicting social target');
  }
  return { id, author, key, kind };
}

function externalKind(value: string) {
  check(moduleId.test(value), 'Invalid external scope');
  return value.split(':').slice(0, 2).join(':');
}

function readEmoji(e: UnsignedEvent) {
  const emoji = tags(e, 'emoji');
  if (!emoji.length) return;
  const [, shortcode, image] = emoji[0]!;
  const url = image && webUrl(image);
  check(emoji.length === 1 && shortcode && /^[\w-]+$/.test(shortcode) && url
    && e.content === ':' + shortcode + ':', 'Invalid custom emoji');
  return { shortcode, url };
}

function readDiscussion(e: UnsignedEvent) {
  const parsed = parseComment(e);
  const scope = (root: boolean) => {
    const ptr = root ? parsed.root : parsed.reply;
    const k = one(e, root ? 'K' : 'k');
    check(ptr, 'Missing comment scope');
    const external = optional(e, root ? 'I' : 'i');
    const coordinate = optional(e, root ? 'A' : 'a');
    const id = optional(e, root ? 'E' : 'e');
    if ('value' in ptr) {
      check(!coordinate && !id && externalKind(ptr.value) === k, 'Invalid external scope kind');
      return { key: ptr.value, kind: k, author: undefined, id: undefined };
    }
    const kind = kindNumber(k);
    check(!external && !('id' in ptr && coordinate), 'Ambiguous comment scope');
    const key = 'id' in ptr ? ptr.id : coordinate!;
    const hinted = tags(e, root ? 'E' : 'e')[0]?.[3];
    const author = 'id' in ptr ? ptr.author ?? tag(e, root ? 'P' : 'p') : ptr.pubkey;
    check(isHash(author) && values(e, root ? 'P' : 'p').includes(author), 'Invalid comment author');
    if (!('id' in ptr)) check(kind === address(key).kind, 'Conflicting comment kind');
    check((id === undefined || isHash(id)) && (!hinted || hinted === author), 'Invalid comment id or author');
    return { key, kind, author, id };
  };
  const root = scope(true), parent = scope(false);
  check(parent.kind === kinds.comment || (parent.key === root.key && parent.author === root.author
    && parent.kind === root.kind), 'Conflicting comment thread');
  const position = optional(e, 'position'), tick = optional(e, 'tick');
  if (position !== undefined) check(/^\d+(\.\d+)?$/.test(position) && Number.isFinite(Number(position)), 'Invalid position');
  return { family, type: 'comment' as const, root, parent,
    position: position === undefined ? undefined : Number(position),
    tick: tick === undefined ? undefined : uint(tick, 'tick') };
}

/** Reading and composing replies must agree on exactly which signed revision owns the thread. */
export function matchesDiscussion(target: NostrEvent | string, { root, parent }: ReturnType<typeof readDiscussion>) {
  if (typeof target === 'string') return typeof root.kind === 'string' && root.key === target;
  return (root.key === target.id || (isReplaceable(target.kind) && root.key === coordinate(target)))
    && root.author === target.pubkey && root.kind === target.kind && (!root.id || root.id === target.id)
    && (parent.kind === kinds.comment || !parent.id || parent.id === target.id);
}

function readRequest(e: UnsignedEvent) {
  const recipient = one(e, 'p');
  const key = optional(e, 'a'), id = optional(e, 'e');
  const k = optional(e, 'k'), amount = optional(e, 'amount');
  const relays = tags(e, 'relays')[0]?.slice(1).map(relayUrl).filter(r => r !== undefined);
  check(e.kind === kinds.zapRequest && isHash(recipient) && relays?.length && tags(e, 'relays').length === 1,
    'Invalid zap request');
  check(id === undefined || isHash(id), 'Invalid zap target');
  const kind = k === undefined ? undefined : kindNumber(k);
  if (key) {
    const target = address(key);
    check(kind === undefined || kind === target.kind, 'Invalid zap kind');
  }
  const amountMsat = amount === undefined ? undefined : uint(amount, 'zap amount');
  check(amountMsat !== 0, 'Invalid zap amount');
  return { family, type: 'zapRequest' as const, key, id, kind, recipient, relays, amountMsat, lnurl: optional(e, 'lnurl') };
}

function readReceipt(e: UnsignedEvent) {
  const description = one(e, 'description');
  const request = verifyEnvelope(JSON.parse(description), e.created_at);
  const { key, id, recipient, kind, amountMsat, lnurl } = readRequest(request);
  const k = optional(e, 'k');
  const receiptKind = k === undefined ? kind : kindNumber(k);
  check((kind === undefined || receiptKind === kind) && (!key || receiptKind === undefined || address(key).kind === receiptKind)
    && optional(e, 'a') === key && optional(e, 'e') === id && one(e, 'p') === recipient
    && (optional(e, 'P') ?? request.pubkey) === request.pubkey, 'Receipt does not match request');
  return { family, type: 'receipt' as const, key, id, recipient, kind: receiptKind, amountMsat, lnurl,
    requestId: request.id, sender: request.pubkey, provider: e.pubkey,
    invoice: one(e, 'bolt11'), descriptionHash: hash(description) };
}
export type ReceiptClaim = ReturnType<typeof readReceipt>;

/** NIP-57 F. Use an independently resolved provider and a validated invoice. Settlement remains unproven. */
export function matchesProvider(claim: ReceiptClaim, provider: { recipient: string; nostrPubkey: string; lnurl?: string },
  verifyInvoice: (invoice: string) => { amountMsat: number; descriptionHash: string } | undefined): boolean {
  if (claim.recipient !== provider.recipient || claim.provider !== provider.nostrPubkey
    || (claim.lnurl !== undefined && claim.lnurl !== provider.lnurl)) return false;
  try {
    const invoice = verifyInvoice(claim.invoice);
    return !!invoice && isUInt(invoice.amountMsat) && invoice.amountMsat > 0 && invoice.descriptionHash === claim.descriptionHash
      && (claim.amountMsat === undefined || invoice.amountMsat === claim.amountMsat);
  } catch { return false; }
}

function readReport(e: UnsignedEvent) {
  const author = one(e, 'p');
  const ids = values(e, 'e'), hashes = values(e, 'x');
  check(isHash(author) && ids.length && [...ids, ...hashes].every(isHash), 'Invalid report target');
  const reasons = e.tags.flatMap(([t, , reason]) => (t === 'x' || t === 'e' || t === 'p')
    ? reportTypes.filter(name => name === reason) : []);
  check(reasons.length, 'Missing report type');
  return { family, type: 'report' as const, author, ids, hashes, reasons: distinct(reasons) };
}

function readHandler(e: UnsignedEvent, writing: boolean) {
  const supported = values(e, 'k').map(kindNumber);
  check(supported.length, 'Missing handler kinds');
  if (writing && supported.some(k => webKinds.includes(k))) check(webProtocol(e), 'Invalid Web handler protocol');
  const web = tags(e, 'web').flatMap(([, template, pointer]) => {
    if (!template || template.split('<bech32>').length !== 2) return [];
    try {
      const url = new URL(template.replace('<bech32>', 'nostr'));
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return [{ template, pointer }];
    } catch { /* Skip unusable templates independently. */ }
    return [];
  });
  const metadata: unknown = e.content ? JSON.parse(e.content) : {};
  check(isRecord(metadata), 'Invalid handler metadata');
  return { family, type: 'handler' as const, d: one(e, 'd'), supported, web,
    name: typeof metadata.name === 'string' ? metadata.name : undefined };
}

export function readSocial(e: UnsignedEvent, writing = false) {
  switch (e.kind) {
    case kinds.reaction:
      return { family, type: 'reaction' as const, ...readTarget(e), reaction: e.content || '+', emoji: readEmoji(e) };
    case kinds.externalReaction: {
      const key = one(e, 'i');
      check(externalKind(key) === one(e, 'k'), 'Invalid external reaction');
      return { family, type: 'externalReaction' as const, key, reaction: e.content || '+' };
    }
    case kinds.repost: {
      const target = readTarget(e);
      if (writing) {
        check(target.kind !== kinds.quote && relayUrl(tags(e, 'e').at(-1)?.[2] ?? ''), 'Invalid repost target');
        check(target.key || e.content, 'Missing repost content');
      }
      if (e.content) {
        const embedded = verifyEnvelope(JSON.parse(e.content), e.created_at);
        check(embedded.id === target.id && (!target.key || coordinate(embedded) === target.key)
          && (!target.author || target.author === embedded.pubkey)
          && (target.kind === undefined || target.kind === embedded.kind), 'Reposted event mismatch');
      }
      return { family, type: 'repost' as const, ...target };
    }
    case kinds.quote: {
      const items = values(e, 'q').map(reference);
      check(items.length, 'A quote must reference an item');
      return { family, type: 'quote' as const, items };
    }
    case kinds.comment: return readDiscussion(e);
    case kinds.zapRequest: return readRequest(e);
    case kinds.receipt:
      check(!writing, 'Only payment services issue receipts');
      return readReceipt(e);
    case kinds.label: {
      const items = itemsOf(e);
      const facets = distinct(facetsOf(e));
      check(items.length && facets.length && (!tags(e, 'L').length || values(e, 'L').includes('wubl')), 'Missing wubl label or target');
      return { family, type: 'label' as const, items, facets };
    }
    case kinds.report: return readReport(e);
    case kinds.deletion: {
      const items = itemsOf(e);
      check(items.length && (!writing || items.every(i => isHash(i) || address(i).pubkey === e.pubkey)), 'Invalid deletion');
      return { family, type: 'deletion' as const, items };
    }
    case kinds.bookmarks: return { family, type: 'bookmarks' as const, items: itemsOf(e) };
    case kinds.crate: return { family, type: 'crate' as const, d: one(e, 'd'), title: one(e, 'title'), items: itemsOf(e) };
    case kinds.interests: return { family, type: 'interests' as const, topics: distinct(values(e, 't')) };
    case kinds.handler: return readHandler(e, writing);
    case kinds.recommendation: {
      const handlers = tags(e, 'a').map(([, target, hint, platform]) => {
        check(target && address(target).kind === kinds.handler, 'Invalid handler reference');
        return { target, relay: hint ? relayUrl(hint) : undefined, platform };
      });
      return { family, type: 'recommendation' as const, kind: kindNumber(one(e, 'd')), handlers };
    }
    default: throw new InvalidEvent('Unknown social kind');
  }
}

function build(pubkey: string, kind: number, tags: string[][], content = '', createdAt?: number) {
  const event = unsigned(pubkey, kind, tags, content, createdAt);
  readSocial(event, true);
  return event;
}

function hint(relay?: string) {
  if (!relay) return '';
  const valid = relayUrl(relay);
  check(valid, 'Invalid relay hint');
  return valid;
}

function references(event: NostrEvent, relay?: string) {
  const url = hint(relay);
  const result = [['e', event.id, url, event.pubkey], ['p', event.pubkey], ['k', String(event.kind)]];
  if (isReplaceable(event.kind)) result.unshift(['a', coordinate(event), url]);
  return result;
}

export function reaction(pubkey: string, target: NostrEvent, content: string | { shortcode: string; url: string } = '+',
  relay?: string, createdAt?: number) {
  const result = references(verifyEnvelope(target), relay);
  if (typeof content !== 'string') {
    result.push(['emoji', content.shortcode, content.url]);
    content = ':' + content.shortcode + ':';
  }
  return build(pubkey, kinds.reaction, result, content, createdAt);
}
export function externalReaction(pubkey: string, target: string, content = '+', createdAt?: number) {
  return build(pubkey, kinds.externalReaction, [['i', target], ['k', externalKind(target)]], content, createdAt);
}
export function repost(pubkey: string, target: NostrEvent, relay: string, createdAt?: number) {
  check(relay, 'A repost needs a relay hint');
  const event = verifyEnvelope(target);
  check(event.kind !== kinds.quote, 'Expected a generic repost target');
  const content = isReplaceable(event.kind) ? '' : JSON.stringify(event);
  check(!content || !tags(event, '-').length, 'Cannot embed protected content');
  return build(pubkey, kinds.repost, references(event, relay), content, createdAt);
}
export function quote(pubkey: string, target: NostrEvent, content: string, relay?: string, createdAt?: number) {
  const event = verifyEnvelope(target);
  const url = hint(relay), relays = url ? [url] : [];
  const key = isReplaceable(event.kind) ? coordinate(event) : undefined;
  const pointer = key ? naddrEncode({ ...address(key), relays }) : neventEncode({ id: event.id, author: event.pubkey, relays });
  return build(pubkey, kinds.quote, [key ? ['q', key, url] : ['q', event.id, url, event.pubkey]],
    [content, 'nostr:' + pointer].filter(Boolean).join('\n'), createdAt);
}

export interface CommentOptions {
  relay?: string;
  parent?: NostrEvent;
  parentRelay?: string;
  position?: number;
  tick?: number;
}
export function comment(pubkey: string, target: NostrEvent | string, content: string,
  opts: CommentOptions = {}, createdAt?: number) {
  let root: string[][], parent: string[][];
  const event = typeof target === 'string' ? target : verifyEnvelope(target);
  if (typeof event === 'string') {
    const kind = externalKind(event);
    root = [['I', event], ['K', kind]];
    parent = [['i', event], ['k', kind]];
  } else {
    parent = references(event, opts.relay);
    root = [isReplaceable(event.kind) ? ['A', coordinate(event), hint(opts.relay)]
      : ['E', event.id, hint(opts.relay), event.pubkey], ['K', String(event.kind)], ['P', event.pubkey]];
  }
  if (opts.parent) {
    const reply = verifyEnvelope(opts.parent);
    check(reply.kind === kinds.comment && matchesDiscussion(event, readDiscussion(reply)), 'Parent belongs to another discussion');
    parent = references(reply, opts.parentRelay);
  }
  const result = [...root, ...parent];
  if (opts.position !== undefined) result.push(['position', String(opts.position)]);
  if (opts.tick !== undefined) result.push(['tick', String(opts.tick)]);
  return build(pubkey, kinds.comment, result, content, createdAt);
}

export function label(pubkey: string, target: string, facets: string[], content = '', relay?: string, createdAt?: number) {
  return build(pubkey, kinds.label, [['L', 'wubl'], ...distinct(facets).map(f => ['l', f, 'wubl']),
    linkTag({ target, relay: hint(relay) })], content, createdAt);
}

export function report(pubkey: string, target: NostrEvent, reason: ReportType, content: string,
  opts: { x?: string; server?: string } = {}, createdAt?: number) {
  const event = verifyEnvelope(target);
  const result = [['e', event.id, reason], ['p', event.pubkey]];
  if (opts.x !== undefined) {
    check(values(event, 'x').includes(opts.x), 'Hash is not in this version');
    result.unshift(['x', opts.x, reason]);
  }
  if (opts.server !== undefined) {
    const server = webUrl(opts.server, true);
    check(server, 'Invalid server');
    result.push(['server', server]);
  }
  return build(pubkey, kinds.report, result, content, createdAt);
}

/** Coordinate deletion covers versions through createdAt. Pin a specific revision with scope 'version'. */
export function deletion(pubkey: string, target: NostrEvent, scope: 'item' | 'version' = 'item', reason = '', createdAt?: number) {
  const event = verifyEnvelope(target);
  check(event.pubkey === pubkey && event.kind !== kinds.deletion, 'Cannot delete this event');
  const ref = scope === 'item' && isReplaceable(event.kind) ? ['a', coordinate(event)] : ['e', event.id];
  return build(pubkey, kinds.deletion, [ref, ['k', String(event.kind)]], reason, createdAt);
}

/** Sign and deliver to an LNURL callback. Kind 9734 never belongs on a relay. */
export function zapRequest(pubkey: string, target: NostrEvent, input: {
  amountMsat: number; relays: string[]; recipient?: string; comment?: string; lnurl?: string;
}, createdAt?: number) {
  const event = verifyEnvelope(target);
  const request = makeZapRequest({ event, amount: input.amountMsat, relays: distinct(input.relays.map(hint)), comment: input.comment });
  if (input.recipient) request.tags.find(t => t[0] === 'p')![1] = input.recipient;
  if (input.lnurl) request.tags.push(['lnurl', input.lnurl]);
  return build(pubkey, kinds.zapRequest, request.tags, request.content, createdAt);
}

/** Largest remainders with stable tie breaking. Preserve the exact millisatoshi total. */
export function splitZap(amountMsat: number, splits: readonly Split[]) {
  check(isUInt(amountMsat) && amountMsat && splits.length, 'Invalid split amount');
  let total = 0n;
  for (const split of splits) {
    check(isHash(split.pubkey) && isUInt(split.weight) && split.weight && relayUrl(split.relay), 'Invalid zap split');
    total += BigInt(split.weight);
  }
  const shares = splits.map(({ pubkey, relay, weight }) => {
    const numerator = BigInt(amountMsat) * BigInt(weight);
    return { pubkey, relay, amountMsat: Number(numerator / total), remainder: numerator % total };
  });
  const units = amountMsat - shares.reduce((sum, s) => sum + s.amountMsat, 0);
  for (const s of [...shares].sort((a, b) => Number(b.remainder - a.remainder)).slice(0, units)) s.amountMsat++;
  return shares.filter(s => s.amountMsat > 0).map(({ pubkey, relay, amountMsat }) => ({ pubkey, relay, amountMsat }));
}

const links = (items: string[]) => distinct(items).map(target => linkTag({ target }));
export function bookmarks(pubkey: string, items: string[], createdAt?: number) {
  return build(pubkey, kinds.bookmarks, links(items), '', createdAt);
}
export function crate(pubkey: string, d: string, title: string, items: string[], createdAt?: number) {
  return build(pubkey, kinds.crate, [['d', d], ['title', title], ['t', 'wubl'], ...links(items)], '', createdAt);
}
export function interests(pubkey: string, topics: string[], createdAt?: number) {
  return build(pubkey, kinds.interests, distinct(topics.map(t => t.toLowerCase())).map(t => ['t', t]), '', createdAt);
}

/** NIP-89 metadata only. The caller supplies the handler route when the application supports it. */
export function handler(pubkey: string, template: string, createdAt?: number, protocol?: WebProtocol) {
  const supported = protocol ? webKinds : [...itemTypes.map(t => kinds[t]), kinds.manifest];
  const d = protocol ? 'wubl-' + protocol : 'wubl';
  const event = build(pubkey, kinds.handler, [['d', d], ...(protocol ? [['T', protocol]] : []), ...supported.map(k => ['k', String(k)]),
    ['web', template, 'naddr'], ['web', template, 'nevent']], JSON.stringify({ name: 'wubl' }), createdAt);
  check(readHandler(event, true).web.length === 2, 'Invalid web handler template');
  return event;
}
export function recommendation(pubkey: string, kind: number, target: string, relay?: string, createdAt?: number) {
  return build(pubkey, kinds.recommendation, [['d', String(kind)], ['a', target, hint(relay), 'web']], '', createdAt);
}
