import { afterEach, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, verifiedSymbol } from 'nostr-tools/pure';
import { getEventHash } from 'applesauce-core/helpers';

afterEach(() => {
  vi.doUnmock('nostr-wasm/gzipped');
  vi.resetModules();
});

const secret = generateSecretKey();
const signed = (content: string) => finalizeEvent({
  kind: 1, created_at: 1700000000, tags: [['t', '曲'], ['empty', ''], ['v', '"\\\n', '😀']], content,
}, secret);

it('checks canonical IDs and Schnorr signatures equivalently before and after the WASM verifier is ready', async () => {
  const { verifyEnvelope, warmupVerification } = await import('../src/wire.ts');
  const originals = ['', '🎹 One 🎷', 'quote " slash \\ e\u0301', '\0\n\t', 'a'.repeat(65000)].map(signed);
  const vectors = originals.map(e => {
    const changed = { ...e, created_at: e.created_at + 1 };
    const forged = [
      { ...e, content: 'substituted', [verifiedSymbol]: true },
      { ...e, id: '0'.repeat(64) }, { ...e, id: e.id.slice(1) }, { ...e, sig: '0'.repeat(128) },
      { ...e, sig: e.sig.slice(2) }, { ...e, pubkey: 'f'.repeat(64) },
      { ...changed, id: getEventHash(changed) }, { ...e, tags: [['t', 'other']] },
      { ...e, content: 'changed', toJSON: () => e },
    ];
    return { signed: e, forged };
  });
  const check = () => {
    for (const { signed, forged } of vectors) {
      expect(verifyEnvelope(signed).id).toBe(signed.id);
      for (const raw of forged) expect(() => verifyEnvelope(raw)).toThrow();
    }
  };
  check();
  const ready = warmupVerification();
  expect(warmupVerification()).toBe(ready);
  expect(await ready).toBe(true);
  check();
});

it('retains the pure verifier when the host prevents WASM compilation', async () => {
  vi.doMock('nostr-wasm/gzipped', () => ({ initNostrWasm: async () => { throw Error('WASM blocked'); } }));
  const { verifyEnvelope, warmupVerification } = await import('../src/wire.ts');
  expect(await warmupVerification()).toBe(false);
  const e = signed('works');
  expect(verifyEnvelope(e).id).toBe(e.id);
  expect(() => verifyEnvelope({ ...e, content: 'tampered' })).toThrow('signature');
});
