// verifyDevice: a kept copy of a module loaded by address is checked offline (address, signature, every blob).
import { describe, expect, it } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19, type Event as NostrEvent } from 'nostr-tools';
import { createHash } from 'node:crypto';
import { assertEventMatches, verifyDevice } from '../src/resolve.ts';

const html = '<!doctype html><html><head><title>TONE</title></head><body><script>/* a module */</script></body></html>';
const bytes = new TextEncoder().encode(html);
const hex = createHash('sha256').update(bytes).digest('hex');

/** A current NIP-5D named manifest (kind 35129) in the shape kehto's parseNappletManifest accepts. */
function manifest(sk: Uint8Array, d = 'tone', x = hex): NostrEvent {
  return finalizeEvent({
    kind: 35129,
    created_at: 1_765_000_000,
    content: 'A test tone',
    tags: [['d', d], ['title', 'TONE'], ['x', x], ['server', 'https://blobs.invalid']],
  }, sk);
}

const sk = generateSecretKey();
const event = manifest(sk);
const naddr = nip19.naddrEncode({ kind: 35129, pubkey: getPublicKey(sk), identifier: 'tone', relays: ['wss://relay.invalid'] });
const blobs = new Map([[hex, bytes]]);
/** The event as a song file carries it: JSON, so nothing nostr-tools cached on the object comes along. */
const asJson = (e: unknown) => JSON.parse(JSON.stringify(e)) as Record<string, unknown>;

describe('verifyDevice', () => {
  it('verifies a copy with no network and returns the verified bytes, event and blobs', async () => {
    const fetchSpy = globalThis.fetch;
    globalThis.fetch = (() => { throw new Error('no network in this test'); }) as typeof fetch;
    try {
      const r = await verifyDevice(naddr, { event: asJson(event), blobs });
      expect(r.html).toBe(html);
      expect(r.hash).toBe(hex);
      expect(r.title).toBe('TONE');
      expect(r.address).toBe(naddr);
      expect(r.event.id).toBe(event.id);
      expect([...r.blobs.keys()]).toEqual([hex]);
      // nostr: prefix and an nevent naming the same event work too.
      await expect(verifyDevice(`nostr:${naddr}`, { event: asJson(event), blobs })).resolves.toMatchObject({ hash: hex });
      const nevent = nip19.neventEncode({ id: event.id, author: event.pubkey, kind: 35129 });
      await expect(verifyDevice(nevent, { event: asJson(event), blobs })).resolves.toMatchObject({ hash: hex });
    } finally { globalThis.fetch = fetchSpy; }
  });

  it('refuses a tampered blob', async () => {
    const bad = new Uint8Array(bytes); bad[bad.length - 2] ^= 1;
    await expect(verifyDevice(naddr, { event: asJson(event), blobs: new Map([[hex, bad]]) })).rejects.toThrow(/hash/i);
  });

  it('refuses a copy missing its blob', async () => {
    await expect(verifyDevice(naddr, { event: asJson(event), blobs: new Map() })).rejects.toThrow(/not in the copy/);
  });

  it('refuses an event the address does not name', async () => {
    const other = manifest(generateSecretKey()); // another author, same d
    await expect(verifyDevice(naddr, { event: asJson(other), blobs })).rejects.toThrow(/not the one this address names/);
    const otherD = manifest(sk, 'other'); // same author, another d
    await expect(verifyDevice(naddr, { event: asJson(otherD), blobs })).rejects.toThrow(/not the one this address names/);
    const nevent = nip19.neventEncode({ id: other.id });
    await expect(verifyDevice(nevent, { event: asJson(event), blobs })).rejects.toThrow(/not the one this address names/);
    const wrongAuthor = nip19.neventEncode({ id: event.id, author: other.pubkey });
    await expect(verifyDevice(wrongAuthor, { event: asJson(event), blobs })).rejects.toThrow(/not the one this address names/);
    expect(() => assertEventMatches('npub1xyz', event)).toThrow(/not an address/);
  });

  it('refuses a bad signature, even on the very object nostr-tools already verified', async () => {
    const sig = event.sig.slice(0, -1) + (event.sig.endsWith('0') ? '1' : '0');
    await expect(verifyDevice(naddr, { event: { ...asJson(event), sig }, blobs })).rejects.toThrow(/signature/i);
    // The same author re-signs nothing: a changed field breaks the id and the signature.
    await expect(verifyDevice(naddr, { event: { ...asJson(event), content: 'changed' }, blobs })).rejects.toThrow(/signature/i);
    // finalizeEvent marks its result verified; a spread copy with another sig must still be checked.
    await expect(verifyDevice(naddr, { event: { ...event, sig }, blobs })).rejects.toThrow(/signature/i);
  });

  it('refuses a malformed event', async () => {
    await expect(verifyDevice(naddr, { event: { ...asJson(event), tags: 'x' }, blobs })).rejects.toThrow(/malformed/);
    await expect(verifyDevice(naddr, { event: null, blobs })).rejects.toThrow(/malformed/);
  });
});
