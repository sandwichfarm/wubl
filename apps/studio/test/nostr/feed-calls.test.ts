import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeWav, SAMPLE_RATE } from '@wubl/engine';
import { comment, file, hash, item, kinds, reaction, track, type ByteProvider, type NostrEvent, type RelayIO, type UnsignedEvent } from '@wubl/nostr';
import { makeZapReceipt } from 'nostr-tools/nip57';
import { of, throwError } from 'rxjs';
import { social } from '../../src/nostr/social.ts';
import { feedCalls } from '../../src/nostr/feed-calls.ts';
import type { FeedList } from '../../src/nostr/feed-read.ts';
import type { ItemContext } from '../../src/nostr/feed-context.ts';
import type { Fetch } from '../../src/nostr/zap.ts';
import { stemsAsset } from '../../src/nostr/release-assets.ts';
import { client, fakeRelays, HUB, now, person, until } from './discover-fakes.ts';

const closers: (() => void)[] = [];
afterEach(() => { for (const c of closers.splice(0)) c(); });

const nadia = person('nadia'), joe = person('joe'), provider = person('provider');
const pcm = new Float32Array([0.25, -0.5, 0.125, 0.75]);
const wav = encodeWav(pcm, SAMPLE_RATE, 'f32'), x = hash(wav);
const project = new TextEncoder().encode('{}');
const song = nadia.sign(item(nadia.pk, { type: 'song', d: 'tram', title: 'Late Tram',
  files: [file(project, { m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' })] }, now - 20));
const mix = nadia.sign(track(nadia.pk, { d: 'tram', title: 'Late Tram', artist: 'nadia', duration: 92,
  audio: { x, size: wav.byteLength, m: 'audio/wav', url: `https://files.test/${x}.wav` } }, now - 10));
const SONG = `${kinds.song}:${nadia.pk}:tram`, MIX = `${kinds.track}:${nadia.pk}:tram`;
const said = joe.sign(comment(joe.pk, mix, 'that bass drop', { position: 72.5 }, now - 5));
const early = nadia.sign(comment(nadia.pk, mix, 'intro', { position: 3 }, now - 4));
const liked = nadia.sign(reaction(nadia.pk, mix, '+', undefined, now - 3));
const stems = nadia.sign(stemsAsset({ projectId: 'tram', songD: 'tram', songHash: 'h', title: 'Late Tram', artist: 'nadia',
  license: 'CC-BY-4.0', servers: () => ['https://files.test'] },
  [{ part: 'drums' }], { song: true, stems: true }).build(nadia.pk, now - 15)[0]!);
const STEMS = `${kinds.stems}:${nadia.pk}:tram-stems`;

/** Relays that keep what is published to them, and a blob server for the mix. */
function world(extra: NostrEvent[] = []) {
  const relays = fakeRelays({ [HUB]: [nadia.profile(now, { lud16: 'nadia@pay.example' }), joe.profile(now), song, mix, stems, said, early, liked, ...extra] });
  const io: RelayIO = { ...relays.io, publish: (url, e) => { relays.push(url, e as NostrEvent); return of({ ok: true }); } };
  const blobs: ByteProvider = ({ uri }) => uri.endsWith(x + '.wav') ? wav : undefined;
  return { relays, io, providers: { https: blobs, blossom: blobs } };
}
const settings = { relays: [HUB], lookupRelays: [] };
function session(owner: string | null, w = world()) {
  const s = social({ owner, settings, io: w.io, paceMs: 1, providers: w.providers });
  closers.push(() => s.close());
  return s;
}
const latest = <T>() => { const box: { v?: T } = {}; return { box, set: (v: T) => { box.v = v; } }; };
const songCard = (l?: FeedList) => l?.items.find((i) => i.key === SONG);

describe('FEED in the account’s session', () => {
  it('lists a song and its mix as one card, comments naming the mix, and keeps them while DISCOVER closes', async () => {
    const s = session(null), view = latest<FeedList>();
    void s.feed({ source: 'global' }, view.set);
    await until(() => !!songCard(view.box.v) && view.box.v!.items.some((i) => i.type === 'comments'), 'the song card');
    const card = songCard(view.box.v)!;
    expect(card).toMatchObject({ type: 'songs', target: MIX, play: { key: MIX, revision: mix.id, kind: kinds.track }, lightning: true });
    expect(view.box.v!.items.find((i) => i.key === said.id)?.comment).toMatchObject({ position: 72.5, root: { title: 'Late Tram', author: 'nadia' } });
    // FEED plays through its own reader: closing DISCOVER does not cut it.
    const playing = s.feedAudio(card.play.key, card.play.revision);
    s.closeDiscover();
    expect(Array.from(await playing)).toEqual([0.25, 0.125, -0.5, 0.75]);
    // OPEN and DISCOVER's calls find FEED's events.
    expect(s.entry(SONG).event.id).toBe(song.id);
  });

  it('follows the cards in view: reactions, comments in timeline order, and what the account adds', async () => {
    const w = world(), s = session(joe.pk, w), view = latest<FeedList>(), ctx = latest<ItemContext[]>();
    void s.feed({ source: 'global' }, view.set);
    await until(() => !!songCard(view.box.v), 'the song card');
    void s.feedContext([SONG], ctx.set);
    await until(() => ctx.box.v?.[0]?.comments.length === 2, 'the comments');
    expect(ctx.box.v![0]).toMatchObject({ key: SONG, reactions: 1, reacted: false, sats: 0 });
    expect(ctx.box.v![0]!.comments.map((c) => [c.text, c.position, c.author])).toEqual([['intro', 3, 'nadia'], ['that bass drop', 72.5, 'you']]);

    const sign = async (e: UnsignedEvent) => joe.sign(e);
    expect(await s.react(SONG, sign)).toEqual({ ok: true, text: 'sent · 1 of 1 relays' });
    const r = w.relays.store[HUB]!.find((e) => e.kind === kinds.reaction && e.pubkey === joe.pk)!;
    expect(r.tags).toContainEqual(['e', mix.id, '', nadia.pk]);
    await until(() => !!ctx.box.v?.[0]?.reacted, 'the account’s reaction');
    expect(ctx.box.v![0]!.reactions).toBe(2);

    expect(await s.comment(SONG, '  lovely  ', 12.345, sign)).toMatchObject({ ok: true });
    const c = w.relays.store[HUB]!.find((e) => e.kind === kinds.comment && e.pubkey === joe.pk && e.content === 'lovely')!;
    expect(c.tags).toEqual(expect.arrayContaining([['A', MIX, ''], ['K', String(kinds.track)], ['P', nadia.pk], ['position', '12.3']]));
    await until(() => ctx.box.v?.[0]?.comments.length === 3, 'the account’s comment');
    expect(ctx.box.v![0]!.comments.map((x) => x.text)).toEqual(['intro', 'lovely', 'that bass drop']);
  });

  it('gives a stems row its own context, not its song’s', async () => {
    const s = session(null), view = latest<FeedList>(), ctx = latest<ItemContext[]>();
    void s.feed({ source: 'global' }, view.set);
    await until(() => !!view.box.v?.items.some((i) => i.key === STEMS && i.song === SONG), 'the stems row');
    void s.feedContext([STEMS, SONG], ctx.set);
    await until(() => ctx.box.v?.find((c) => c.key === SONG)?.comments.length === 2, 'the song’s comments');
    expect(ctx.box.v!.find((c) => c.key === STEMS)).toMatchObject({ reactions: 0, comments: [] });
  });

  it('reads one person’s activity beside FEED: their items and the comments they left, naming what they are about', async () => {
    const w = world([joe.follows([nadia])]), s = session(joe.pk, w), all = latest<FeedList>(), theirs = latest<FeedList>();
    void s.feed({ source: 'global' }, all.set);
    void s.feed({ source: 'global', author: joe.pk }, theirs.set);
    await until(() => !!theirs.box.v?.items.length && !!songCard(all.box.v), 'both lanes');
    await until(() => !!theirs.box.v?.items[0]?.comment?.root, 'the comment’s subject');
    expect(theirs.box.v!.items.map((i) => [i.type, i.pubkey])).toEqual([['comments', joe.pk]]);
    expect(theirs.box.v!.items[0]!.comment).toMatchObject({ text: 'that bass drop', root: { key: MIX, title: 'Late Tram', author: 'nadia' } });
    // Each lane follows its own cards: ACTIVITY's context does not replace FEED's.
    const feedCtx = latest<ItemContext[]>(), personCtx = latest<ItemContext[]>();
    let ended = false, feedEnded = false;
    const following = s.feedContext([SONG], feedCtx.set).then(() => { feedEnded = true; });
    void s.feedContext([theirs.box.v!.items[0]!.key], personCtx.set, 'person').then(() => { ended = true; });
    await until(() => feedCtx.box.v?.[0]?.comments.length === 2 && personCtx.box.v?.length === 1, 'both contexts');
    s.closeFeed('person');
    await until(() => ended, 'ACTIVITY’s context to end');
    expect(feedEnded).toBe(false);
    expect(s.entry(SONG).event.id).toBe(song.id);
    s.closeFeed();
    await following;
  });

  it('replies in a comment card’s thread, and says in one line when signing fails', async () => {
    const w = world(), s = session(joe.pk, w), view = latest<FeedList>();
    void s.feed({ source: 'global' }, view.set);
    await until(() => !!view.box.v?.items.some((i) => i.key === early.id && i.comment?.root), 'the comment card');
    expect(await s.comment(early.id, 'agreed', 99, async (e) => joe.sign(e))).toMatchObject({ ok: true });
    const reply = w.relays.store[HUB]!.find((e) => e.content === 'agreed')!;
    expect(reply.tags).toEqual(expect.arrayContaining([['A', MIX, ''], ['K', String(kinds.track)], ['e', early.id, '', nadia.pk], ['k', String(kinds.comment)]]));
    expect(reply.tags.some((t) => t[0] === 'position')).toBe(false);
    expect(await s.react(SONG, async () => { throw new Error('the signer said no'); })).toEqual({ ok: false, text: 'the signer said no' });
  });

  it('is read-only signed out', async () => {
    const s = session(null), view = latest<FeedList>();
    void s.feed({ source: 'global' }, view.set);
    await until(() => !!songCard(view.box.v), 'the song card');
    const sign = async (e: UnsignedEvent) => joe.sign(e);
    expect(await s.react(SONG, sign)).toEqual({ ok: false, text: 'sign in to react or comment' });
    expect(await s.comment(SONG, 'hi', undefined, sign)).toEqual({ ok: false, text: 'sign in to react or comment' });
  });
});

describe('zaps from a FEED card', () => {
  const PAY = { tag: 'payRequest', callback: 'https://pay.example/cb', minSendable: 1000, maxSendable: 100_000_000, allowsNostr: true, nostrPubkey: provider.pk };
  function lnurlServer() {
    const asked: string[] = [];
    const fetch: Fetch = async (url) => {
      asked.push(url);
      const body = url.includes('/.well-known/lnurlp/nadia') ? PAY : url.startsWith(PAY.callback) ? { pr: 'lnbc210n1fakeinvoice' } : undefined;
      return { ok: !!body, status: body ? 200 : 404, json: async () => body };
    };
    return { fetch, asked };
  }

  it('asks the lightning address only when asked, signs out with a throwaway key, and is PAID by the provider’s receipt', async () => {
    const w = world(), c = client(w.io), lnurl = lnurlServer();
    const feeds = feedCalls({ client: c, owner: null, pace: 1, fetch: lnurl.fetch });
    closers.push(() => { feeds.stop(); c.close(); });
    const view = latest<FeedList>();
    void feeds.calls.feed({ source: 'global' }, view.set);
    await until(() => !!songCard(view.box.v), 'the song card');
    expect(lnurl.asked).toEqual([]);

    const invoice = await feeds.calls.zapInvoice(SONG, 21, 'great tune', null);
    expect(invoice).toMatchObject({ ok: true, sats: 21, invoice: 'lnbc210n1fakeinvoice', nostrPubkey: provider.pk });
    if (!invoice.ok) return;
    const request = JSON.parse(new URL(lnurl.asked[1]!).searchParams.get('nostr')!) as NostrEvent;
    expect(request).toMatchObject({ kind: kinds.zapRequest, content: 'great tune', id: invoice.requestId });
    expect(request.pubkey).not.toBe(nadia.pk);
    expect(request.tags).toEqual(expect.arrayContaining([['p', nadia.pk], ['e', mix.id], ['amount', '21000']]));
    // Never on a relay.
    expect(Object.values(w.relays.store).flat().some((e) => e.kind === kinds.zapRequest)).toBe(false);

    let paid: { sats: number } | undefined;
    const watching = feeds.calls.watchZap(SONG, invoice, (p) => { paid = p; });
    const receipt = (by: typeof provider) => by.sign({ ...makeZapReceipt({ zapRequest: JSON.stringify(request), bolt11: invoice.invoice, paidAt: new Date() }), pubkey: by.pk });
    w.relays.push(HUB, receipt(joe));
    await new Promise((r) => setTimeout(r, 20));
    expect(paid).toBeUndefined();
    w.relays.push(HUB, receipt(provider));
    await watching;
    expect(paid).toEqual({ sats: 21 });

    // Both events make claims. Only the matching provider could confirm the invoice above.
    const context = latest<ItemContext[]>();
    void feeds.calls.feedContext([SONG], context.set);
    await until(() => context.box.v?.[0]?.sats === 42, 'both distinct receipt claims');
    expect(context.box.v?.[0]).toMatchObject({ key: SONG, sats: 42 });

    // A dialog closed unpaid stops watching.
    const again = await feeds.calls.zapInvoice(SONG, 5, '', null);
    if (!again.ok) throw new Error(again.text);
    const closed = new AbortController(), stopped = feeds.calls.watchZap(SONG, again, () => { throw new Error('not paid'); }, closed.signal);
    closed.abort();
    await stopped;

    // A failed receipt subscription also ends the watch without confirming payment.
    const read = vi.spyOn(c, 'discover').mockReturnValueOnce(throwError(() => new Error('relay offline')));
    const onPaid = vi.fn();
    try { await feeds.calls.watchZap(SONG, again, onPaid); } finally { read.mockRestore(); }
    expect(onPaid).not.toHaveBeenCalled();
  });

  it('says when the author has no lightning address', async () => {
    const w = world(), c = client(w.io);
    const feeds = feedCalls({ client: c, owner: null, pace: 1, fetch: async () => { throw new Error('no fetch expected'); } });
    closers.push(() => { feeds.stop(); c.close(); });
    w.relays.push(HUB, nadia.profile(now + 1));
    const view = latest<FeedList>();
    void feeds.calls.feed({ source: 'global' }, view.set);
    await until(() => songCard(view.box.v)?.lightning === false, 'the song card');
    expect(await feeds.calls.zapInvoice(SONG, 21, '', null)).toEqual({ ok: false, text: 'nadia has no lightning address' });
  });
});

describe('activity and module lookup in FEED', () => {
  it('refuses to publish if the signer switched accounts after reading the feed', async () => {
    const w = world(), s = session(joe.pk, w), view = latest<FeedList>();
    void s.feed({ source: 'global' }, view.set);
    await until(() => !!songCard(view.box.v), 'the song card');
    const switched = await s.react(SONG, async e => nadia.sign(e));
    expect(switched).toMatchObject({ ok: false, text: expect.stringMatching(/another account/) });
    expect(w.relays.store[HUB]!.filter(e => e.kind === kinds.reaction)).toEqual([liked]);
  });

  it('fetches a missing comment subject for a single author without adding it to their activity', async () => {
    const w = world(), s = session(null, w), view = latest<FeedList>();
    void s.feed({ source: 'global', author: joe.pk }, view.set);
    await until(() => !!view.box.v?.items[0]?.comment?.root, 'the remote subject');
    expect(view.box.v?.items).toMatchObject([{ key: said.id, comment: { root: { key: MIX, title: 'Late Tram' } } }]);
    expect(w.relays.reads.flatMap(r => r.filters)).toContainEqual(
      expect.objectContaining({ authors: [nadia.pk], kinds: [kinds.track], '#d': ['tram'] }));
  });

  it('returns a load address only while the matching module card is listed', async () => {
    const s = session(null, world([nadia.module('echo', 'Echo')])), view = latest<FeedList>();
    const key = kinds.module + ':' + nadia.pk + ':echo';
    void s.feed({ source: 'global' }, view.set);
    await until(() => !!view.box.v?.items.find(i => i.key === key), 'module card');
    expect(s.feedTarget(key)).toMatchObject({ ok: true, address: expect.stringMatching(/^naddr1/) });
    expect(s.feedTarget(SONG)).toBeNull();
    s.closeFeed();
    expect(s.feedTarget(key)).toBeNull();
  });
});
