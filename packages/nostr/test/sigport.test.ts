import { describe, expect, it, vi } from 'vitest';
import { guest } from '@sigport/core/adapters/guest';
import { finalizeEvent, generateSecretKey, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import { sessionSigning, signIn } from '../src/sigport.ts';
import { Settings } from '../src/settings.ts';
import { kinds, unsigned, verifyEnvelope } from '../src/wire.ts';

describe('headless Sigport', () => {
  it('does not start detection, pairing or sign-in on construction', () => {
    const session = signIn();
    try {
      expect(session.getState()).toMatchObject({ status: 'idle', active: null });
      expect(session.adapters.map(a => a.id)).toEqual(['extension', 'remote', 'passkey']);
    } finally { session.destroy(); }
  });

  it('detects an injected NIP-07 provider and signs only after explicit account and action choices', async () => {
    const secret = generateSecretKey();
    const browser = {
      getPublicKey: vi.fn(async () => getPublicKey(secret)),
      signEvent: vi.fn(async (template: EventTemplate) => finalizeEvent(template, secret)),
    };
    vi.stubGlobal('nostr', browser);
    vi.stubGlobal('window', globalThis);
    const session = signIn({ include: ['extension'], waitMs: 0 });
    try {
      await session.detect();
      expect(session.getState().availability.extension).toBe('ready');
      expect(browser.getPublicKey).not.toHaveBeenCalled();
      await session.choose('extension');
      expect(session.getState().active?.pubkey).toBe(getPublicKey(secret));
      expect(browser.signEvent).not.toHaveBeenCalled();
      const settings = new Settings(getPublicKey(secret));
      const signing = sessionSigning(session, settings, () => ({ approved: true }));
      const challenge = await signing.auth('wss://relay.example', 'challenge');
      expect(verifyEnvelope(challenge).pubkey).toBe(settings.pubkey);
      expect(browser.signEvent).toHaveBeenCalledTimes(1);
    } finally {
      session.destroy();
      vi.unstubAllGlobals();
    }
  });

  it('uses the active Applesauce account and observes logout without a DOM or live relay', async () => {
    const session = signIn({ adapters: [guest()], waitMs: 0 });
    try {
      await session.detect();
      await session.choose('guest');
      const key = session.getState().active!.pubkey;
      const signing = sessionSigning(session, new Settings(key), () => ({ approved: true }));
      const event = unsigned(key, kinds.profile, [], '{"name":"piano"}');
      expect(verifyEnvelope(await signing.sign(event)).pubkey).toBe(key);
      const envelope = await signing.savePreferences({ format: 'wubl.prefs.studio/1', theme: 'night' });
      expect(await signing.openPrivate(envelope)).toMatchObject({ preferences: { theme: 'night' } });
      session.signOut();
      await expect(signing.sign(event)).rejects.toThrow(/Sign in/);
    } finally { session.destroy(); }
  });
});
