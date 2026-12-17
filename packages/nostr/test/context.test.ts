import { describe, expect, it } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { makeZapReceipt } from 'nostr-tools/nip57';
import { matchesContext, summarizeContext } from '../src/context.ts';
import { file } from '../src/files.ts';
import { item } from '../src/items.ts';
import { parseEvent } from '../src/parse.ts';
import { availability } from '../src/releases.ts';
import { bookmarks, comment, crate, externalReaction, label, quote, reaction, report, repost, zapRequest } from '../src/social.ts';
import { hash, kinds, unsigned, type UnsignedEvent } from '../src/wire.ts';

const keys = Array.from({ length: 3 }, () => generateSecretKey());
const owner = getPublicKey(keys[0]!), curator = getPublicKey(keys[1]!), stranger = getPublicKey(keys[2]!);
const relay = 'wss://music.example', when = 1765000000;
const read = (e: UnsignedEvent) => parseEvent(finalizeEvent(e, keys.find(sk => getPublicKey(sk) === e.pubkey)!));
const trust = (pubkey: string) => pubkey === curator ? 0.9 : 0;
const sound = file('tone', { m: 'audio/wav' });
const target = read(item(owner, { type: 'sample', subtype: 'one-shot', d: 'click', title: 'Click', files: [sound] }, when));
const alternate = read(item(owner, { type: 'sample', subtype: 'one-shot', d: 'other', title: 'Other', files: [sound] }, when));

describe('metadata for one item', () => {
  it('deduplicates across relays and counts the latest reaction per author in first-seen order', () => {
    const like = read(reaction(curator, target.event, '+', relay, when));
    const other = read(reaction(stranger, target.event, '', relay, when + 1));
    const changed = read(reaction(curator, target.event, '🔥', relay, when + 2));
    const share = read(repost(curator, target.event, relay));
    const note = read(quote(stranger, target.event, 'try this'));
    const unconnected = read(reaction(stranger, alternate.event));
    const stale = read(reaction(curator, target.event, '-', relay, when - 1));
    const summary = summarizeContext(target, [like, other, share, share, changed, note, like, unconnected, stale]);
    expect(summary.reactions).toEqual([changed, other]);
    expect([...summary.reactionCounts]).toEqual([['🔥', 1], ['+', 1]]);
    expect(summary.reposts).toEqual([share]);
    expect(summary.quotes).toEqual([note]);
  });

  it('rejects stray e tags, wrong target kinds/authors and mismatched coordinates', () => {
    for (const extra of [['e', alternate.event.id], ['a', alternate.key], ['p', stranger], ['k', '33576']]) {
      const bad = read(unsigned(curator, 7, [['e', target.event.id], extra], '+', when));
      expect(matchesContext(target, bad)).toBe(false);
    }
    const unrelated = read(unsigned(stranger, kinds.follows, [['p', owner]]));
    const deleted = read(unsigned(owner, 5, [['a', target.key]]));
    expect(matchesContext(target, unrelated)).toBe(false);
    expect(matchesContext(target, deleted)).toBe(false);
  });

  it('threads replies by the uppercase scope even when a child arrives before its parent', () => {
    const first = read(comment(stranger, target.event, 'at 12s', { position: 12 }));
    const reply = read(comment(curator, target.event, 'answer', { parent: first.event }));
    const other = read(comment(curator, alternate.event, 'elsewhere'));
    const second = read(comment(owner, target.event, 'another', { parent: first.event }));
    const forged = read(unsigned(stranger, kinds.comment, [
      ['A', target.key], ['K', String(target.event.kind)], ['P', owner],
      ['e', first.key], ['p', curator], ['k', '1111'],
    ], 'wrong parent author'));
    const summary = summarizeContext(target, [reply, other, first, reply, forged, second]);
    expect(summary.comments).toEqual([reply, first, second]);
    expect(summary.replies.get(first.key)).toEqual([reply, second]);
    const otherRevision = read({ ...first.event, tags: first.event.tags.map(t => t[0] === 'e' ? ['e', alternate.event.id] : t) });
    expect(matchesContext(target, otherRevision)).toBe(false);
    expect(() => comment(owner, target.event, 'wrong revision', { parent: otherRevision.event })).toThrow(/another/);
    const addressOnly = read({ ...first.event, tags: first.event.tags.filter(t => t[0] !== 'e') });
    expect(matchesContext(target, addressOnly)).toBe(true);
    const external = read(comment(stranger, 'wubl:device:keys', 'presets?'));
    const like = read(externalReaction(owner, 'wubl:device:keys'));
    const answer = read(comment(owner, 'wubl:device:keys', 'yes', { parent: external.event }));
    const bundled = summarizeContext('wubl:device:keys', [first, external, like, answer]);
    expect(bundled.comments).toEqual([external, answer]);
    expect(bundled.replies.get(external.key)).toEqual([answer]);
    expect(bundled.reactions).toEqual([like]);
    expect(summarizeContext(target, [external]).comments).toEqual([]);
  });

  it('accepts regular-event roots without relay or author hints on E and e', () => {
    const regular = read(reaction(stranger, target.event));
    const response = read(unsigned(curator, 1111, [
      ['E', regular.key], ['P', stranger], ['K', '7'], ['e', regular.key], ['p', stranger], ['k', '7'],
    ], 'an answer'));
    expect(matchesContext(regular, response)).toBe(true);
    const minimalRequest = read(unsigned(owner, kinds.zapRequest, [['p', stranger], ['e', regular.key], ['relays', relay]]));
    const envelope = makeZapReceipt({ zapRequest: JSON.stringify(minimalRequest.event), bolt11: 'claim', paidAt: new Date() });
    const tags = [...envelope.tags.filter(t => t[0] !== 'P'), ['k', '7']];
    expect(matchesContext(regular, parseEvent(finalizeEvent({ ...envelope, tags }, keys[2]!)))).toBe(true);
    const mismatched = { ...envelope, tags: [...envelope.tags, ['k', '9']] };
    expect(matchesContext(regular, parseEvent(finalizeEvent(mismatched, keys[2]!)))).toBe(false);
  });

  it('combines trust per distinct labeller and follows a reported hash across listings and authors', () => {
    const copied = read(item(stranger, { type: 'pack', subtype: 'mixed', title: 'Pack', d: 'pack', files: [sound] }));
    const flag = read(report(curator, copied.event, 'malware', 'unsafe', { x: sound.x }));
    const complaint = read(report(stranger, target.event, 'spam', 'not good'));
    const elsewhere = read(report(curator, alternate.event, 'spam', 'different target'));
    const safe = read(label(curator, target.key, ['genre:folk']));
    const again = read(label(curator, target.key, ['genre:folk', 'key:am']));
    const crowd = read(label(stranger, target.event.id, ['genre:folk', 'key:bm']));
    const summary = summarizeContext(target, [complaint, elsewhere, flag, safe, again, crowd], trust);
    expect(summary.reports).toEqual([complaint, flag]);
    expect(summary.trustedReports).toEqual([flag]);
    expect(summarizeContext(target, [flag]).trustedReports).toEqual([]);
    expect(summary.endorsements).toEqual([
      { facet: 'genre:folk', authors: [curator, stranger], trustedAuthors: [curator], weight: 0.9 },
      { facet: 'key:am', authors: [curator], trustedAuthors: [curator], weight: 0.9 },
      { facet: 'key:bm', authors: [stranger], trustedAuthors: [], weight: 0 },
    ]);
  });

  it('applies replacements before joining crates, availability and derivative links', () => {
    const list = read(crate(curator, 'sounds', 'Sounds', [target.key], when));
    const newer = read(crate(curator, 'sounds', 'Sounds', [alternate.key], when + 1));
    const saved = read(bookmarks(owner, [target.event.id]));
    const derived = read(item(curator, { type: 'pack', subtype: 'mixed', d: 'mix', title: 'Mix', members: [target.key] }));
    const mirror = { d: 'blossom:' + hash(target.key).slice(0, 12), locators: [{ transport: 'blossom' as const, uri: 'https://files.example' }] };
    const available = read(availability(curator, { ...mirror, hashes: [sound.x] }, when));
    const unrelated = read(availability(stranger, { ...mirror, items: [target.key], hashes: [hash('other bytes')] }, when));
    const withdrawn = read(availability(curator, { ...mirror, hashes: [] }, when + 2));
    const summary = summarizeContext(target, [list, saved, derived, unrelated, available]);
    expect(summary.curation).toEqual([list, saved]);
    expect(summary.related).toEqual([derived]);
    expect(summary.availability).toEqual([available]);
    expect(summarizeContext(target, [newer, list]).curation).toEqual([]);
    expect(summarizeContext(target, [available, withdrawn]).availability).toEqual([]);
  });

  it('only associates receipt claims for this recipient and revision, without crediting a payment', () => {
    const claim = (recipient: string) => {
      const request = finalizeEvent(zapRequest(curator, target.event, { recipient, amountMsat: 1000, relays: [relay] }, when), keys[1]!);
      const envelope = makeZapReceipt({ zapRequest: JSON.stringify(request), bolt11: 'unverified', paidAt: new Date() });
      return parseEvent(finalizeEvent(envelope, keys[2]!));
    };
    const addressed = claim(owner), misdirected = claim(stranger);
    const summary = summarizeContext(target, [addressed, misdirected, addressed], trust);
    expect(summary.receiptClaims).toEqual([addressed]);
    expect(summary).not.toHaveProperty('amountMsat');
    expect(matchesContext(alternate, addressed)).toBe(false);
  });

  it('associates a contributor claim only if the signed item names that split', () => {
    const collab = read(item(owner, { type: 'sample', subtype: 'one-shot', d: 'loop', title: 'Loop', files: [sound],
      splits: [{ pubkey: curator, relay, weight: 1 }] }));
    const request = read(zapRequest(owner, collab.event, { recipient: curator, amountMsat: 1000, relays: [relay] }));
    const envelope = makeZapReceipt({ zapRequest: JSON.stringify(request.event), bolt11: 'claim', paidAt: new Date() });
    expect(matchesContext(collab, parseEvent(finalizeEvent(envelope, keys[2]!)))).toBe(true);
  });
});
