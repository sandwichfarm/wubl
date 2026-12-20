import { describe, expect, it } from 'vitest';
import { defaultSettings, promptTypes, settingGroups, Settings, validateSettings, type SettingsStorage } from '../src/settings.ts';
import { kinds } from '../src/wire.ts';

const alice = 'a'.repeat(64), bob = 'b'.repeat(64);
function store() {
  const values = new Map<string, string>();
  const storage: SettingsStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  return { values, storage };
}

describe('account-local settings', () => {
  it('covers every default, keeps an explicit manual source list and normalizes without excluding local relays', () => {
    const settings = new Settings(alice);
    expect(Object.keys(settingGroups).sort()).toEqual(Object.keys(defaultSettings()).sort());
    expect(settings.current).toMatchObject({ giveBack: false, privateRelays: [], skipPrompts: [], timeoutMs: 60_000 });
    expect(settings.current.relays).toContain('wss://nos.lol/');
    const relays = ['ws://localhost:1234', 'ws://localhost:1234/', 'wss://MUSIC.example'];
    settings.update({ relays, authors: [bob], curators: [bob, bob], crates: ['30004:' + bob + ':keys'], transports: [] });
    expect(settings.current).toMatchObject({
      relays: ['ws://localhost:1234/', 'wss://music.example/'], authors: [bob], curators: [bob], transports: [],
    });
    relays.pop();
    expect(settings.current.relays).toHaveLength(2);
    expect(() => settings.current.skipPrompts.push('deletion')).toThrow();
    expect(() => new Settings('invalid')).toThrow();
  });

  it('groups prompts by operation, persists per account and can undo some or reset all', () => {
    const { values, storage } = store();
    const settings = new Settings(alice, storage);
    const history: string[][] = [];
    const sub = settings.changes$.subscribe(s => history.push(s.skipPrompts));
    settings.setSkip(['sample', 'comment', 'reaction'], true);
    settings.setSkip(['comment', 'reaction'], false);
    expect(history).toEqual([[], ['sample', 'comment', 'reaction'], ['sample']]);
    expect(new Settings(alice, storage).current.skipPrompts).toEqual(['sample']);
    expect(new Settings(bob, storage).current.skipPrompts).toEqual([]);
    settings.setSkip(promptTypes, true);
    expect(settings.current.skipPrompts).toHaveLength(promptTypes.length);
    expect(new Set(promptTypes).size).toBe(promptTypes.length);
    expect(promptTypes).toContain('auth');
    expect(promptTypes).toContain('upload');
    expect(promptTypes).toContain('preferences.transports.open');
    expect(promptTypes).not.toContain('receipt');
    settings.setSkip(promptTypes, false);
    expect(settings.current.skipPrompts).toEqual([]);
    settings.reset();
    expect(values.size).toBe(0);
    expect(settings.current).toEqual(validateSettings({}));
    sub.unsubscribe();
  });

  it('uses auto for older accounts and scopes the waveform choice to new reads for this owner', () => {
    const { values, storage } = store();
    values.set('wubl:nostr:settings:' + alice, JSON.stringify({ version: 1, values: { maxAuthors: 42 } }));
    const settings = new Settings(alice, storage);
    expect(settingGroups.waveformSource).toBe('discovery');
    const first = settings.current;
    expect(first).toMatchObject({ maxAuthors: 42, waveformSource: 'auto' });
    settings.update({ waveformSource: 'publisher' });
    expect(first.waveformSource).toBe('auto');
    const seen: string[] = [];
    const sub = settings.changes$.subscribe(s => seen.push(s.waveformSource));
    settings.update({ waveformSource: 'local' });
    expect(new Settings(alice, storage).current).toMatchObject({ maxAuthors: 42, waveformSource: 'local' });
    expect(new Settings(bob, storage).current.waveformSource).toBe('auto');
    settings.reset();
    expect(seen).toEqual(['publisher', 'local', 'auto']);
    sub.unsubscribe();
  });

  it('never applies unknown, malformed or out-of-range values, even from a stored snapshot', () => {
    const { values, storage } = store();
    const settings = new Settings(alice, storage);
    settings.update({ maxAuthors: 12 });
    const [key] = [...values.keys()];
    for (const bad of [
      { secret: 'private' }, { relays: ['wss://user:pass@relay.example'] }, { privateRelays: null },
      { curators: [alice.toUpperCase()] }, { crates: [kinds.album + ':' + bob + ':record'] },
      { crates: ['30004:' + alice + ':' + 'x'.repeat(2048)] },
      { transports: ['unknown'] }, { allowPrivateHints: 1 }, { timeoutMs: 0 }, { maxAuthors: 10001 },
      { maxRelays: 2.5 }, { maxEventsPerRequest: 0 }, { giveBack: 'true' }, { skipPrompts: ['*'] },
      { waveformSource: 'remote' }, { waveformSource: null }, { waveformSource: ['auto'] },
    ]) expect(() => validateSettings(bad)).toThrow();
    expect(() => settings.update({ maxAuthors: -1 })).toThrow();
    expect(new Settings(alice, storage).current.maxAuthors).toBe(12);
    for (const bad of ['{broken', '{"version":1,"values":{"skipPrompts":["*"]}}']) {
      values.set(key!, bad);
      expect(new Settings(alice, storage).current.skipPrompts).toEqual([]);
    }
    const future = '{"version":9,"values":{"skipPrompts":["sample"]}}';
    values.set(key!, future);
    expect(() => new Settings(alice, storage)).toThrow(/version/);
    expect(values.get(key!)).toBe(future);
  });

  it('does not expose failed storage writes to subscribers', () => {
    const { storage } = store();
    storage.setItem = () => { throw new Error('quota'); };
    const settings = new Settings(alice, storage);
    expect(() => settings.setSkip(['auth'], true)).toThrow('quota');
    expect(settings.current.skipPrompts).toEqual([]);
  });
});
