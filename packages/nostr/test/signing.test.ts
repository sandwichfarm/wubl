import { describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { v2 } from 'nostr-tools/nip44';
import { file } from '../src/files.ts';
import { item } from '../src/items.ts';
import { parseEvent } from '../src/parse.ts';
import { Settings } from '../src/settings.ts';
import { Signing, type Review, type ReviewDecision, type Signer } from '../src/signing.ts';
import { kinds, nowSeconds, unsigned, verifyEnvelope } from '../src/wire.ts';

const sk = generateSecretKey();
const pubkey = getPublicKey(sk);
const other = generateSecretKey();
const conversationKey = v2.utils.getConversationKey(sk, pubkey);
const approve = () => ({ approved: true, skipNext: true });

function pendingReview() {
  let resolve!: (decision: ReviewDecision) => void;
  const promise = new Promise<ReviewDecision>(done => { resolve = done; });
  return { promise, resolve };
}

function account() {
  return {
    getPublicKey: vi.fn(async () => pubkey),
    signEvent: vi.fn(async (template: Parameters<Signer['signEvent']>[0]) => finalizeEvent(template, sk)),
    nip44: {
      encrypt: vi.fn(async (key: string, value: string) => v2.encrypt(value, v2.utils.getConversationKey(sk, key))),
      decrypt: vi.fn(async (key: string, value: string) => v2.decrypt(value, v2.utils.getConversationKey(sk, key))),
    },
  };
}

function fixture(review: Review = approve) {
  const signer = account();
  const settings = new Settings(pubkey);
  const ask = vi.fn(review);
  const signing = new Signing(settings, () => signer, ask);
  const progress: string[] = [];
  signing.progress$.subscribe(s => progress.push(s.type + '.' + s.stage));
  return { signer, signing, settings, ask, progress };
}

function sample() {
  return item(pubkey, { type: 'sample', d: 'snare', title: 'Snare', subtype: 'one-shot',
    files: [file('recorded', { m: 'audio/wav' })] });
}

describe('review and exact signing', () => {
  it('waits for review, separates mutable objects and goes straight to the signer on the next approved type', async () => {
    const decision = pendingReview();
    const { signer, signing, settings, ask, progress } = fixture(req => {
      req.event!.tags[0]![1] = 'mutated';
      return decision.promise;
    });
    const input = sample();
    const pending = signing.sign(input);
    input.content = 'not approved';
    expect(signer.getPublicKey).not.toHaveBeenCalled();
    expect(signer.signEvent).not.toHaveBeenCalled();
    expect(progress).toEqual(['sample.review']);
    decision.resolve(approve());
    const signed = await pending;
    expect(verifyEnvelope(signed)).toMatchObject({ content: '', tags: sample().tags, pubkey });
    expect(settings.current.skipPrompts).toEqual(['sample']);
    await signing.sign(sample());
    expect(ask).toHaveBeenCalledTimes(1);
    expect(signer.signEvent).toHaveBeenCalledTimes(2);
    expect(progress).toEqual(['sample.review', 'sample.signer', 'sample.complete', 'sample.signer', 'sample.complete']);
    settings.setSkip(['sample'], false);
    await signing.sign(sample());
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('separates migration, conversation and relay authentication from other event types', async () => {
    const { signing, ask, settings } = fixture();
    settings.setSkip(['sample', 'asset', 'song'], true);
    await signing.sign(sample(), { migration: true });
    await signing.sign(item(pubkey, { type: 'asset', d: 'chat', title: 'Chat', subtype: 'conversation',
      files: [file('chat', { m: 'application/json' })] }));
    settings.setSkip(['conversation'], false);
    await signing.sign(item(pubkey, { type: 'song', title: 'Song', d: 'session', includeConversations: true,
      files: [file('{}', { role: 'project', path: 'project.json', m: 'application/vnd.wubl.project+json' }),
        file('{}', { path: 'conversations.json', m: 'application/json' })] }));
    const auth = await signing.auth('wss://music.example', 'challenge');
    expect(parseEvent(auth).data.family).toBe('auth');
    expect(auth.tags).toEqual([['relay', 'wss://music.example'], ['challenge', 'challenge']]);
    expect(ask.mock.calls.map(([r]) => r.type)).toEqual(['migration', 'conversation', 'conversation', 'auth']);
    await expect(signing.sign(unsigned(pubkey, kinds.profile, [], '{}'), { migration: true })).rejects.toThrow();
    await expect(signing.auth('wss://music.example', '')).rejects.toThrow();
  });

  it('rejects invalid input and declines without touching the signer or changing skip policy', async () => {
    const { signer, signing, progress, settings, ask } = fixture(() => ({ approved: false, skipNext: true }));
    await expect(signing.sign({ ...sample(), tags: [] })).rejects.toThrow();
    await expect(signing.sign({ ...sample(), pubkey: getPublicKey(other) })).rejects.toThrow();
    await expect(signing.sign(sample())).rejects.toMatchObject({ name: 'AbortError' });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(signer.getPublicKey).not.toHaveBeenCalled();
    expect(settings.current.skipPrompts).toEqual([]);
    expect(progress).toEqual(['sample.review', 'sample.cancelled']);
    await expect(new Signing(settings, () => null, approve).sign(sample())).rejects.toThrow(/Sign in/);
  });

  it('merges concurrent approvals, respects in-flight resets and reports storage errors without losing a signature', async () => {
    const { signing, settings } = fixture();
    await Promise.all([signing.sign(sample()), signing.auth('wss://music.example', 'challenge')]);
    expect([...settings.current.skipPrompts].sort()).toEqual(['auth', 'sample']);
    settings.reset();
    const pending = signing.sign(sample());
    settings.setSkip(['sample'], false);
    await pending;
    expect(settings.current.skipPrompts).toEqual([]);
    const again = signing.sign(sample());
    settings.reset();
    await again;
    expect(settings.current.skipPrompts).toEqual([]);

    const storage = { getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('quota'); } };
    const local = new Settings(pubkey, storage);
    const signer = account();
    const flow = new Signing(local, () => signer, approve);
    const updates = vi.fn();
    flow.progress$.subscribe(updates);
    expect(verifyEnvelope(await flow.sign(sample())).pubkey).toBe(pubkey);
    expect(updates).toHaveBeenLastCalledWith(expect.objectContaining({ stage: 'complete', skipSaved: false }));
    expect(local.current.skipPrompts).toEqual([]);
    expect(signer.signEvent).toHaveBeenCalledTimes(1);
  });

  it('rejects a dishonest or failing signer and never remembers a failed approval', async () => {
    const { signer, signing, progress, settings } = fixture();
    signer.getPublicKey.mockResolvedValueOnce(getPublicKey(other));
    await expect(signing.sign(sample())).rejects.toThrow(/another account/);
    expect(signer.signEvent).not.toHaveBeenCalled();
    signer.signEvent.mockImplementationOnce(async input => finalizeEvent({ ...input, content: 'substitution' }, sk));
    await expect(signing.sign(sample())).rejects.toThrow(/changed/);
    signer.signEvent.mockImplementationOnce(async input => finalizeEvent(input, other));
    await expect(signing.sign(sample())).rejects.toThrow(/changed/);
    signer.signEvent.mockImplementationOnce(async input => {
      const signed = finalizeEvent(input, sk);
      signed.tags.push(['secret', 'mutated']);
      return signed;
    });
    await expect(signing.sign(sample())).rejects.toThrow(/signature/);
    signer.signEvent.mockRejectedValueOnce(new Error('locked'));
    await expect(signing.sign(sample())).rejects.toThrow('locked');
    expect(settings.current.skipPrompts).toEqual([]);
    expect(progress.at(-1)).toBe('sample.failed');
  });

  it('stops if an account changes at review or while signing, even for the same key', async () => {
    const settings = new Settings(pubkey);
    const first = account(), second = account();
    let active = first;
    const signing = new Signing(settings, () => active, () => {
      active = second;
      return approve();
    });
    await expect(signing.sign(sample())).rejects.toThrow(/changed/);
    expect(first.getPublicKey).not.toHaveBeenCalled();
    second.signEvent.mockImplementationOnce(async input => {
      active = first;
      return finalizeEvent(input, sk);
    });
    await expect(signing.sign(sample())).rejects.toThrow(/changed/);
    expect(settings.current.skipPrompts).toEqual([]);
  });

  it('cancels before, during and after review, including when a signer never settles', async () => {
    const decision = pendingReview();
    const { signing, signer, settings } = fixture(() => decision.promise);
    const abort = new AbortController();
    const pending = signing.sign(sample(), { signal: abort.signal });
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    decision.resolve(approve());
    await expect(signing.sign(sample(), { signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(signer.getPublicKey).not.toHaveBeenCalled();

    const inSigner = new AbortController();
    signer.signEvent.mockImplementationOnce(() => {
      inSigner.abort();
      return new Promise(() => {});
    });
    await expect(signing.sign(sample(), { signal: inSigner.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(settings.current.skipPrompts).toEqual([]);
  });
});

describe('self-encryption and private scopes', () => {
  it('round-trips transport credentials using NIP-44 to self without leaking them to public tags, review, or settings', async () => {
    const { signing, settings, ask, signer } = fixture();
    const input = {
      format: 'wubl.prefs.transports/1' as const, order: ['blossom' as const, 'usenet' as const], giveBack: false,
      usenet: { servers: [{ host: 'private-news.lan', port: 563, tls: true, user: 'me', pass: 'never-share', connections: 3 }] },
      ipfs: { pinning: [{ endpoint: 'https://service.example', token: 'never-share' }] },
      bittorrent: { passkeys: { 'private-news.lan': 'never-share' } },
    };
    const envelope = await signing.savePreferences(input);
    expect(parseEvent(envelope).data).toEqual({ family: 'preferences', d: 'wubl/prefs/transports', concern: 'transports' });
    expect(envelope.tags.map(t => t[0])).toEqual(['d', 'alt']);
    expect(signer.nip44.encrypt.mock.calls[0]![0]).toBe(pubkey);
    expect(await signing.openPrivate(envelope)).toEqual({ family: 'preferences', concern: 'transports', preferences: input });
    expect(signer.nip44.decrypt.mock.calls[0]![0]).toBe(pubkey);
    await signing.openPrivate(envelope);
    await signing.savePreferences({ format: 'wubl.prefs.studio/1', theme: 'black' });
    await signing.savePreferences({ format: 'wubl.prefs.agent/1', mode: 'quiet' });
    expect(ask.mock.calls.map(([r]) => r.type)).toEqual([
      'preferences.transports.save', 'preferences.transports.open', 'preferences.studio.save', 'preferences.agent.save',
    ]);
    expect(JSON.stringify([envelope, settings.current, ask.mock.calls])).not.toMatch(/never-share|private-news/);
    await expect(signing.sign(envelope)).rejects.toThrow();
  });

  it('wraps only the unsigned event and checks draft author, kind, expiry, deletion and distinct prompts', async () => {
    const { signing, ask } = fixture();
    const input = sample();
    const now = nowSeconds();
    const draft = await signing.saveDraft('opaque-id', input);
    expect(draft.kind).toBe(31234);
    expect(draft.tags.slice(0, 2)).toEqual([['d', 'opaque-id'], ['k', '33575']]);
    expect(Number(draft.tags[2]![1])).toBeGreaterThanOrEqual(now + 90 * 86400);
    expect(JSON.stringify(draft)).not.toContain('snare');
    expect(await signing.openPrivate(draft)).toEqual({ family: 'draft', event: input });
    const deletion = await signing.deleteDraft('opaque-id', kinds.sample);
    expect(parseEvent(deletion).data).toMatchObject({ family: 'draft', deleted: true });
    await expect(signing.openPrivate(deletion)).rejects.toThrow();
    await expect(signing.saveDraft('id', input, { expiration: now })).rejects.toThrow();
    await expect(signing.saveDraft('id', { ...input, pubkey: getPublicKey(other) })).rejects.toThrow();
    await expect(signing.saveDraft('id', unsigned(pubkey, kinds.profile, [], '{}'))).rejects.toThrow();
    expect(ask.mock.calls.map(([r]) => r.type)).toEqual(['draft.save', 'draft.open', 'draft.delete']);
  });

  it('rejects a malformed or foreign envelope before review and checks the decrypted document again', async () => {
    const { signing, signer, ask } = fixture();
    const envelope = await signing.saveDraft('x', sample());
    const tampered = { ...envelope, content: 'bad' };
    await expect(signing.openPrivate(tampered)).rejects.toThrow();
    await expect(signing.openPrivate(finalizeEvent({ ...envelope }, other))).rejects.toThrow();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(signer.nip44.decrypt).not.toHaveBeenCalled();
    for (const data of ['not json', JSON.stringify(finalizeEvent(sample(), sk)), JSON.stringify({ ...sample(), kind: kinds.song }),
      JSON.stringify({ ...sample(), pubkey: getPublicKey(other) }), JSON.stringify({ ...sample(), tags: [] })]) {
      const wrapped = finalizeEvent({ ...envelope, content: v2.encrypt(data, conversationKey) }, sk);
      await expect(signing.openPrivate(wrapped)).rejects.toThrow();
    }
    const prefs = await signing.savePreferences({ format: 'wubl.prefs.agent/1' });
    const rebound = finalizeEvent({ ...prefs, tags: [['d', 'wubl/prefs/studio']] }, sk);
    await expect(signing.openPrivate(rebound)).rejects.toThrow(/mismatched/);
  });

  it('never sends plaintext to signEvent, even when NIP-44 is missing, denied, or returns garbage', async () => {
    const { signing, signer, settings, ask } = fixture();
    const agent = { format: 'wubl.prefs.agent/1' } as const;
    await expect(signing.savePreferences({ ...agent, mode: 'x'.repeat(65000) })).rejects.toThrow(/limit/);
    expect(ask).not.toHaveBeenCalled();
    signer.nip44.encrypt.mockResolvedValueOnce('plaintext');
    await expect(signing.savePreferences(agent)).rejects.toThrow(/NIP-44/);
    signer.nip44.encrypt.mockResolvedValueOnce('');
    await expect(signing.saveDraft('x', sample())).rejects.toThrow(/Empty/);
    const basic = { ...signer, nip44: undefined };
    const noEncryption = new Signing(settings, () => basic, approve);
    await expect(noEncryption.savePreferences(agent)).rejects.toThrow(/unavailable/);
    await expect(noEncryption.saveDraft('x', sample())).rejects.toThrow(/unavailable/);
    const reject = new Signing(settings, () => signer, () => ({ approved: false }));
    await expect(reject.savePreferences(agent)).rejects.toThrow(/declined/);
    expect(signer.nip44.encrypt).toHaveBeenCalledTimes(2);
    expect(signer.signEvent).not.toHaveBeenCalled();
    expect(settings.current.skipPrompts).toEqual([]);
  });
});

describe('Blossom upload permits', () => {
  const a = 'a'.repeat(64), b = 'b'.repeat(64);

  it('reviews the exact template, signs once and parses as an unpublishable upload permit', async () => {
    const { signing, ask, signer, settings } = fixture(() => ({ approved: true }));
    const permit = await signing.uploadPermit([a, b, a], { expiration: nowSeconds() + 60, server: ['cdn.example.com'] });
    const request = ask.mock.calls[0]![0];
    expect(request.type).toBe('upload');
    expect(request.kind).toBe(kinds.upload);
    expect(request.event).toMatchObject({ kind: 24242, content: 'Upload wubl files', tags: permit.tags });
    expect(permit.tags.filter(t => t[0] === 'x').map(t => t[1])).toEqual([a, b]);
    expect(permit.tags).toContainEqual(['t', 'upload']);
    expect(permit.tags).toContainEqual(['server', 'cdn.example.com']);
    expect(parseEvent(permit).data).toMatchObject({ family: 'upload', hashes: [a, b], servers: ['cdn.example.com'] });
    expect(signer.signEvent).toHaveBeenCalledTimes(1);
    expect(settings.current.skipPrompts).toEqual([]);
    const expiration = Number(permit.tags.find(t => t[0] === 'expiration')![1]);
    expect(expiration).toBeGreaterThan(nowSeconds());
    const fallback = await signing.uploadPermit([a]);
    expect(Number(fallback.tags.find(t => t[0] === 'expiration')![1])).toBeGreaterThanOrEqual(nowSeconds() + 590);
  });

  it('denies, skips, restores prompts and cancels before the signer is touched', async () => {
    const denied = fixture(() => ({ approved: false }));
    await expect(denied.signing.uploadPermit([a])).rejects.toMatchObject({ name: 'AbortError' });
    expect(denied.signer.getPublicKey).not.toHaveBeenCalled();

    const skipping = fixture(() => ({ approved: true, skipNext: true }));
    await skipping.signing.uploadPermit([a]);
    await skipping.signing.uploadPermit([b]);
    expect(skipping.ask).toHaveBeenCalledTimes(1);
    expect(skipping.settings.current.skipPrompts).toEqual(['upload']);
    skipping.settings.setSkip(['upload'], false);
    await skipping.signing.uploadPermit([b]);
    expect(skipping.ask).toHaveBeenCalledTimes(2);

    const controller = new AbortController();
    const waiting = fixture((_, signal) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason))));
    const pending = waiting.signing.uploadPermit([a], { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toBeDefined();
    expect(waiting.signer.getPublicKey).not.toHaveBeenCalled();
    expect(waiting.progress.at(-1)).toBe('upload.cancelled');
  });

  it('rejects malformed hashes, servers, sizes and tags', async () => {
    const { signing, ask } = fixture();
    await expect(signing.uploadPermit([])).rejects.toThrow(/hashes/);
    await expect(signing.uploadPermit(['A'.repeat(64)])).rejects.toThrow(/hashes/);
    await expect(signing.uploadPermit(Array.from({ length: 101 }, (_, i) => i.toString(16).padStart(64, '0')))).rejects.toThrow(/hashes/);
    await expect(signing.uploadPermit([a], { server: ['https://cdn.example.com/'] })).rejects.toThrow(/server/);
    await expect(signing.uploadPermit([a], { expiration: 1.5 })).rejects.toThrow(/expiration/);
    await expect(signing.uploadPermit([a], { expiration: nowSeconds() - 5 })).rejects.toThrow(/Expired/);
    expect(ask).not.toHaveBeenCalled();
    const base = [['t', 'upload'], ['expiration', String(nowSeconds() + 60)], ['x', a]];
    for (const bad of [[...base, ['x', a]], [...base, ['p', a]], [['t', 'other'], ...base.slice(1)], [...base, ['server', 'x y']], base.slice(0, 2)]) {
      await expect(signing.sign(unsigned(pubkey, kinds.upload, bad, ''))).rejects.toThrow(/upload/i);
    }
  });
});
