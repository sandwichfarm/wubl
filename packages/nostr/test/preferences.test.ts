import { describe, expect, it } from 'vitest';
import {
  isPrivateHost, parsePrivatePreferences, readPreferences, storagePreferences, type StoragePreferences,
} from '../src/preferences.ts';
import { kinds, unsigned } from '../src/wire.ts';

const pubkey = 'a'.repeat(64);
const input: StoragePreferences = {
  transports: [{ name: 'bittorrent', actions: ['fetch', 'seed'] }, { name: 'blossom', actions: ['publish'] }],
  trackers: ['udp://tracker.example:1337/announce', 'wss://tracker.example'],
  gateways: ['https://ipfs.example'], groups: ['alt.binaries.sounds.flac'],
};

describe('public storage choices', () => {
  it('writes only public fields and preserves transport preference order', () => {
    const augmented = { ...input, username: 'secret', server: '10.0.0.1', waveformSource: 'publisher' };
    const e = storagePreferences(pubkey, augmented);
    expect(e.content).toBe('');
    expect(e.kind).toBe(kinds.storage);
    expect(JSON.stringify(e)).not.toMatch(/secret|10\.0\.0\.1|waveformSource|publisher/);
    expect(readPreferences(e)).toEqual({ family: 'storage', ...input });
    const cleared = storagePreferences(pubkey, { transports: [] });
    expect(readPreferences(cleared)).toMatchObject({ transports: [], trackers: [], gateways: [], groups: [] });
  });

  it('rejects credentials, private hosts and unsafe fields on write, skips bad hints on read', () => {
    for (const endpoint of [
      'https://user:pass@ipfs.example', 'https://ipfs.example/?token=key', 'http://localhost:8989',
      'https://dev.internal', 'https://127.1', 'https://[::1]', 'https://ipfs.example/secret',
      'udp://tracker.example/REAL-PASSKEY/announce', 'bad', 'https://[invalid',
      'https://tracker.example/passkey/../announce', 'https://tracker.example/passkey/%2e%2e/',
    ]) {
      expect(() => storagePreferences(pubkey, { ...input, gateways: [endpoint] })).toThrow();
      expect(() => storagePreferences(pubkey, { ...input, trackers: [endpoint] })).toThrow();
    }
    expect(() => storagePreferences(pubkey, { ...input, groups: ['a user'] })).toThrow();
    const e = storagePreferences(pubkey, input);
    e.tags.push(['tracker', 'http://127.0.0.1'], ['transport', 'unknown', 'fetch'], ['new-tag', 'future']);
    expect(readPreferences(e)).toMatchObject(input);
    expect(() => readPreferences(e, true)).toThrow();
    expect(() => readPreferences({ ...e, content: 'private' })).toThrow();
  });

  it('handles local DNS suffixes, legacy IPv4 forms and IPv6 literals', () => {
    for (const host of ['dev', 'site.local.', 'studio.home.arpa', 'localhost', 'host.localhost', '127.1', '0177.1',
      '0', '0x7f000001', '169.254.169.254', '10.1.1.1', '172.20.0.1', '192.168.10.1', '100.64.1.1',
      '198.19.1.1', '224.0.0.1', '[::1]', '[fc00::1]', '[::ffff:7f00:1]', '[2002:7f00:1::]', '[fe80::a]', '[bad'])
      expect(isPrivateHost(host), host).toBe(true);
    for (const host of ['music.example', 'wubl.one', '8.8.8.8', '172.48.32.0', '[2606:4700:4700::1111]'])
      expect(isPrivateHost(host), host).toBe(false);
  });
});

describe('private settings and draft envelopes', () => {
  it('rejects malformed, mislabeled and unexpected private documents', () => {
    for (const bad of [
      { format: 'wubl.prefs.transports/2', order: [], giveBack: false },
      { format: 'wubl.prefs.transports/1', order: ['ipfs', 'ipfs'], giveBack: false },
      { format: 'wubl.prefs.transports/1', order: [], giveBack: false, usenet: { servers: [{ host: 'n', port: -1, tls: true }] } },
      { format: 'wubl.prefs.transports/1', order: [], giveBack: false, ipfs: { pinning: [{ endpoint: 'file:///path' }] } },
      { format: 'wubl.prefs.agent/1', apiKey: 'secret' },
      { format: 'wubl.prefs.agent/1', provider: { apiKey: 'secret' } },
      { format: 'wubl.prefs.studio/1', theme: null },
      { format: 'wubl.prefs.studio/1', keyBindings: { save: 2 } },
    ]) expect(() => parsePrivatePreferences(bad)).toThrow();
    expect(() => parsePrivatePreferences({ format: 'wubl.prefs.studio/1' }, 'agent')).toThrow();
    expect(parsePrivatePreferences({ format: 'wubl.prefs.agent/1', model: 'synth' }).concern).toBe('agent');
    expect(parsePrivatePreferences({ format: 'wubl.prefs.studio/1', keyBindings: { save: 's' } }).concern).toBe('studio');
    expect(parsePrivatePreferences({ format: 'wubl.prefs.transports/1', order: [], giveBack: false }).concern).toBe('transports');
  });

  it('enforces only d and alt for private settings, and d/k with optional expiration for drafts', () => {
    const content = btoa('\x02' + '\x00'.repeat(98));
    const prefs = unsigned(pubkey, kinds.preferences, [['d', 'wubl/prefs/agent']], content);
    expect(readPreferences(prefs)).toMatchObject({ concern: 'agent' });
    expect(() => readPreferences({ ...prefs, tags: [...prefs.tags, ['user', 'oops']] })).toThrow();
    expect(() => readPreferences({ ...prefs, tags: [['d', 'other-app']] })).toThrow();
    for (const bad of ['', 'plaintext', 'A'.repeat(132), 'A'.repeat(131) + '!'])
      expect(() => readPreferences({ ...prefs, content: bad })).toThrow();
    const draft = unsigned(pubkey, kinds.draft, [['d', 'session'], ['k', '33572']], '');
    expect(readPreferences(draft)).toMatchObject({ family: 'draft', kind: kinds.song, deleted: true });
    expect(() => readPreferences({ ...draft, tags: [...draft.tags, ['title', 'private']] })).toThrow();
    expect(() => readPreferences({ ...draft, tags: [['d', 'session'], ['k', '31234']] })).toThrow();
  });
});
