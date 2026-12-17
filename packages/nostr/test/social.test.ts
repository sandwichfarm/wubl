import { describe, expect, it } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { getRepostedEventPointer } from 'nostr-tools/nip18';
import { getReactedEventPointer } from 'nostr-tools/nip25';
import { makeZapReceipt, validateZapRequest } from 'nostr-tools/nip57';
import { parseEvent, validateUnsigned } from '../src/parse.ts';
import {
  bookmarks, comment, crate, deletion, externalReaction, handler, interests, label, matchesProvider, quote, reaction, readSocial,
  recommendation, report, repost, splitZap, zapRequest,
} from '../src/social.ts';
import { coordinate, hash, kinds, tag, unsigned, values, type UnsignedEvent } from '../src/wire.ts';

const sk = generateSecretKey(), pk = getPublicKey(sk);
const owner = generateSecretKey(), author = getPublicKey(owner);
const when = 1765000000, relay = 'wss://music.example/';
const x = hash('artifact');
const item = finalizeEvent(unsigned(author, kinds.manifest, [['d', 'keys'], ['t', 'wubl'], ['x', x]], '', when), owner);
const key = coordinate(item);
const read = (e: UnsignedEvent) => {
  validateUnsigned(e);
  return parseEvent(finalizeEvent(e, sk)).data;
};
const raw = (kind: number, tags: string[][], content = '') => unsigned(pk, kind, tags, content, when);

describe('signed item references', () => {
  it('pins the exact revision in a reaction and a generic repost', () => {
    const like = finalizeEvent(reaction(pk, item, undefined, relay), sk);
    expect(getReactedEventPointer(like)).toMatchObject({ id: item.id, author });
    expect(parseEvent(like).data).toMatchObject({ family: 'social', type: 'reaction', reaction: '+', key, author, id: item.id, kind: item.kind });
    const boost = finalizeEvent(repost(pk, item, relay), sk);
    expect(getRepostedEventPointer(boost)).toMatchObject({ id: item.id, author });
    expect(read(boost)).toMatchObject({ type: 'repost', key, id: item.id, author });
    expect(read({ ...boost, content: JSON.stringify(item) })).toMatchObject({ type: 'repost', id: item.id });
    expect(() => repost(pk, item, '')).toThrow(/relay/);
    expect(() => reaction(pk, item, '😍', 'file:///path')).toThrow(/relay/);
    expect(() => reaction(pk, { ...item, content: 'changed' })).toThrow(/signature/);
  });

  it('uses the last e and p, rejects a conflicting coordinate and verifies embedded events separately', () => {
    const liked = raw(7, [['e', hash('ignored')], ['p', pk], ['e', item.id], ['p', author]]);
    expect(read(liked)).toMatchObject({ reaction: '+', id: item.id, author });
    expect(() => read(raw(7, [['e', item.id], ['p', pk], ['a', key]]))).toThrow(/Conflicting/);
    expect(() => read(raw(16, [['e', hash('wrong'), relay]], JSON.stringify(item)))).toThrow(/mismatch/);
    expect(() => read(raw(16, [['e', item.id, relay]], JSON.stringify({ ...item, content: 'changed' })))).toThrow(/signature/);
  });

  it('distinguishes NIP-30 emoji, external reactions and reposts of regular events', () => {
    const emoji = { shortcode: 'drum-roll', url: 'https://art.example/roll.png' };
    expect(read(reaction(pk, item, emoji))).toMatchObject({ reaction: ':drum-roll:', emoji });
    expect(() => reaction(pk, item, { ...emoji, url: 'javascript:1' })).toThrow(/emoji/);
    expect(() => reaction(pk, item, { ...emoji, shortcode: 'roll:' })).toThrow(/emoji/);
    const external = externalReaction(pk, 'wubl:sha256:' + x, '');
    expect(external.kind).toBe(17);
    expect(read(external)).toMatchObject({ type: 'externalReaction', key: 'wubl:sha256:' + x, reaction: '+' });
    expect(() => read(raw(17, [['i', 'wubl:device:drums'], ['k', 'wubl']]))).toThrow(/external/);
    const regular = finalizeEvent(comment(pk, item, 'plain'), sk);
    const share = repost(pk, regular, relay);
    expect(JSON.parse(share.content).id).toBe(regular.id);
    expect(read(share)).toMatchObject({ id: regular.id });
    expect(() => read({ ...share, content: '' })).toThrow(/content/);
    expect(() => read(raw(16, [['e', regular.id]], JSON.stringify(regular)))).toThrow(/target/);
    const protectedEvent = finalizeEvent({ ...regular, tags: [...regular.tags, ['-']] }, sk);
    expect(() => repost(pk, protectedEvent, relay)).toThrow(/protected/);
  });

  it('uses q and NIP-19 for quotes of addressable and regular events', () => {
    const quoted = quote(pk, item, 'Nice keys', relay);
    expect(quoted.content).toMatch(/^Nice keys\nnostr:naddr1/);
    expect(read(quoted)).toMatchObject({ type: 'quote', items: [key] });
    const regular = finalizeEvent(comment(pk, item, 'nice'), sk);
    const also = quote(pk, regular, '');
    expect(also.content).toMatch(/^nostr:nevent1/);
    expect(read(also)).toMatchObject({ items: [regular.id] });
    expect(() => read(raw(1, []))).toThrow(/quote/);
  });

  it('binds timed NIP-22 replies to the root and to their parent independently', () => {
    const first = finalizeEvent(comment(pk, item, 'Here!', { relay, tick: 61440, position: 38.5 }), sk);
    expect(parseEvent(first).data).toMatchObject({ type: 'comment', root: { key, kind: item.kind, author },
      parent: { key, id: item.id, author }, tick: 61440, position: 38.5 });
    const response = comment(pk, item, 'agreed', { parent: first, position: 0 });
    expect(tag(response, 'A')).toBe(key);
    expect(tag(response, 'P')).toBe(author);
    expect(tag(response, 'p')).toBe(pk);
    expect(tag(response, 'e')).toBe(first.id);
    expect(read(response)).toMatchObject({ root: { key }, parent: { key: first.id, kind: 1111, author: pk }, position: 0 });
    expect(() => comment(pk, 'wubl:device:poly', 'wrong thread', { parent: first })).toThrow(/another/);
    expect(read(comment(pk, first, 'regular root'))).toMatchObject({ root: { key: first.id } });
    expect(() => comment(pk, item, 'x', { tick: 0.1 })).toThrow(/tick/);
    expect(() => comment(pk, item, 'x', { position: -1 })).toThrow(/position/);
  });

  it('accepts bundled modules as external scopes and validates author and kind tags', () => {
    const external = comment(pk, 'wubl:device:drums', 'that snare');
    expect(external.tags).toEqual([['I', 'wubl:device:drums'], ['K', 'wubl:device'], ['i', 'wubl:device:drums'], ['k', 'wubl:device']]);
    expect(read(external)).toMatchObject({ root: { key: 'wubl:device:drums' } });
    expect(() => comment(pk, 'wubl:sha256:abc', 'bad id')).toThrow(/scope/);
    const good = comment(pk, item, 'ok');
    expect(() => read({ ...good, tags: [...good.tags, ['I', 'wubl:device:drums']] })).toThrow(/Ambiguous/);
    expect(() => read({ ...external, tags: [...external.tags, ['E', item.id]] })).toThrow(/scope/);
    for (const [t, value] of [['P', pk], ['p', pk], ['K', '123'], ['k', '123'], ['e', 'bad'], ['a', key + 'elsewhere']]) {
      const bad = { ...good, tags: good.tags.map(row => row[0] === t ? [t!, value!] : row) };
      expect(() => read(bad)).toThrow();
    }
  });

  it('separates labels from reports, reports only attached file hashes, and emits both deletion scopes', () => {
    expect(read(label(pk, key, ['key:am', 'genre:lofi', 'key:am'], 'Corrected'))).toMatchObject({
      type: 'label', facets: ['key:am', 'genre:lofi'], items: [key],
    });
    expect(() => read(raw(1985, [['a', key], ['l', 'genre:lofi', 'other']]))).toThrow(/label/);
    const flagged = report(pk, item, 'malware', 'suspicious', { x, server: 'https://blobs.example' });
    expect(read(flagged)).toMatchObject({ type: 'report', ids: [item.id], hashes: [x], reasons: ['malware'], author });
    expect(() => report(pk, item, 'other', '', { x: hash('other') })).toThrow(/Hash/);
    expect(() => report(pk, item, 'other', '', { server: 'javascript:foo' })).toThrow(/server/);
    expect(() => read(raw(1984, [['x', x, 'malware'], ['p', pk]]))).toThrow(/report target/);
    expect(() => read(raw(1984, [['e', item.id, 'unknown'], ['p', author]]))).toThrow(/report type/);
    expect(deletion(author, item).tags).toEqual([['a', key], ['k', String(kinds.manifest)]]);
    const remove = deletion(author, item, 'version');
    expect(parseEvent(finalizeEvent(remove, owner)).data).toMatchObject({ type: 'deletion', items: [item.id] });
    expect(() => deletion(pk, item)).toThrow(/delete/);
    expect(() => validateUnsigned(raw(5, [['a', key]]))).toThrow(/deletion/);
  });
});

describe('NIP-51 and NIP-89', () => {
  it('keeps list order, collapses duplicate members and allows empty replacements', () => {
    const members = [key, hash('another')];
    expect(read(bookmarks(pk, []))).toMatchObject({ type: 'bookmarks', items: [] });
    expect(read(crate(pk, 'dusty', 'Dusty sounds', [...members, key]))).toMatchObject({
      type: 'crate', d: 'dusty', title: 'Dusty sounds', items: members,
    });
    expect(read(interests(pk, ['Tape', 'strings', 'tape']))).toMatchObject({ topics: ['tape', 'strings'] });
    expect(() => bookmarks(pk, ['not a coordinate'])).toThrow();
  });

  it('returns inert web templates, never executable schemes, and checks recommendation kinds', () => {
    const template = 'https://wubl.example/app/#nostr=<bech32>';
    const app = handler(pk, template);
    expect(read(app)).toMatchObject({ type: 'handler', d: 'wubl', name: 'wubl', supported: [33570,33571,33572,33573,33574,33575,33576,33577,35129],
      web: [{ template, pointer: 'naddr' }, { template, pointer: 'nevent' }] });
    const mixed = { ...app, tags: [...app.tags, ['web', 'javascript:<bech32>'], ['web', '??<bech32>'], ['web', 'https://example.com/']] };
    expect(read(mixed)).toEqual(read(app));
    expect(read({ ...app, content: '' })).toMatchObject({ type: 'handler', name: undefined });
    expect(() => handler(pk, 'javascript:<bech32>')).toThrow(/template/);
    expect(read(recommendation(pk, kinds.sample, coordinate(app), relay))).toMatchObject({
      type: 'recommendation', kind: kinds.sample, handlers: [{ target: coordinate(app), platform: 'web' }],
    });
    expect(() => recommendation(pk, 65536, coordinate(app))).toThrow(/kind/);
    expect(() => recommendation(pk, 7, key)).toThrow(/handler/);
    expect(() => readSocial(raw(555, []))).toThrow(/social kind/);
  });
});

describe('NIP-57 claims', () => {
  const payer = generateSecretKey(), sender = getPublicKey(payer), invoice = 'test-invoice';
  const request = finalizeEvent(zapRequest(sender, item, {
    amountMsat: 21000, relays: [relay, relay], recipient: author, lnurl: 'lnurl1example', comment: 'Nice!',
  }, when + 1), payer);
  const description = JSON.stringify(request);
  const receipt = makeZapReceipt({ zapRequest: description, bolt11: invoice, paidAt: new Date((when + 2) * 1000) });
  const provider = { recipient: author, nostrPubkey: pk, lnurl: 'lnurl1example' };
  const decode = () => ({ amountMsat: 21000, descriptionHash: hash(description) });

  it('checks both signatures and the target before independently testing the provider and invoice', () => {
    expect(validateZapRequest(description)).toBeNull();
    expect(parseEvent(request).data).toMatchObject({ type: 'zapRequest', key, id: item.id, recipient: author, amountMsat: 21000 });
    expect(values(request, 'k')).toEqual([String(item.kind)]);
    const signed = finalizeEvent(receipt, sk);
    const { data } = parseEvent(signed);
    if (data.family !== 'social' || data.type !== 'receipt') throw Error('Expected receipt claim');
    expect(data).toMatchObject({ provider: pk, sender, recipient: author, invoice, key, id: item.id, requestId: request.id });
    expect(matchesProvider(data, provider, decode)).toBe(true);
    expect(matchesProvider(data, { ...provider, nostrPubkey: sender }, decode)).toBe(false);
    expect(matchesProvider(data, { ...provider, lnurl: 'other' }, decode)).toBe(false);
    expect(matchesProvider(data, provider, () => ({ ...decode(), amountMsat: 2000 }))).toBe(false);
    expect(matchesProvider(data, provider, () => ({ ...decode(), descriptionHash: x }))).toBe(false);
    expect(matchesProvider(data, provider, () => { throw Error('Bad invoice'); })).toBe(false);
    expect(() => validateUnsigned(signed)).toThrow(/payment services/);
    expect(() => parseEvent(finalizeEvent({ ...signed, tags: [...receipt.tags, ['k', '9']] }, sk))).toThrow(/match request/);
  });

  it('rejects mismatched outer tags and tampered or unsigned request descriptions', () => {
    for (const [name, value] of [['p', pk], ['P', author], ['e', x], ['a', key + 'new'],
      ['description', JSON.stringify({ ...request, content: 'changed' })], ['description', '{}']]) {
      const tags = receipt.tags.map(t => t[0] === name ? [name!, value!] : t);
      expect(() => parseEvent(finalizeEvent({ ...receipt, tags }, sk))).toThrow();
    }
    expect(() => zapRequest(sender, item, { amountMsat: 0, relays: [relay] })).toThrow(/amount/);
    expect(() => zapRequest(sender, item, { amountMsat: 10, relays: [] })).toThrow(/zap request/);
  });

  it('splits exact whole millisatoshis and resolves equal remainders in input order', () => {
    const splits = [pk, author, sender].map(pubkey => ({ pubkey, relay, weight: 1 }));
    expect(splitZap(5, splits).map(s => s.amountMsat)).toEqual([2, 2, 1]);
    expect(splitZap(1, splits)).toEqual([{ pubkey: pk, amountMsat: 1, relay }]);
    expect(splitZap(1000, splits.map((s, i) => ({ ...s, weight: i === 0 ? 8 : 1 }))).map(s => s.amountMsat)).toEqual([800, 100, 100]);
    expect(splitZap(Number.MAX_SAFE_INTEGER, splits).reduce((sum, s) => sum + s.amountMsat, 0)).toEqual(Number.MAX_SAFE_INTEGER);
    expect(() => splitZap(10, [{ pubkey: pk, relay, weight: -1 }])).toThrow(/split/);
    expect(() => splitZap(0, splits)).toThrow(/amount/);
  });
});
