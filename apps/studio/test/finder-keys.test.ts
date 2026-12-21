import { describe, expect, it } from 'vitest';
import { emptyArrangement } from '@wubl/engine';
import { starterProject } from '../src/starter.ts';
import { keyed, songCommands, type Command } from '../src/ui/finder.ts';
import { KEYMAP, nostrChord } from '../src/ui/keys.ts';

const noop = () => {};
const songStore = (project = starterProject(), markers = [{ tick: 0, name: 'A' }, { tick: 3840, name: 'A' }]) =>
  ({ project, arrangement: { ...emptyArrangement(), markers }, track: 0, scene: 0, deviceSlot: 0, page: 0, seek: noop, launchScene: noop }) as unknown as Parameters<typeof songCommands>[0];

describe('/ FIND keys', () => {
  it('the starter song has clips with the same name on one track (typing P threw each_key_duplicate)', () => {
    const clips = songCommands(songStore()).filter((c) => c.group === 'CLIP').map((c) => c.label);
    expect(clips.length).toBeGreaterThan(new Set(clips).size);
  });

  it('song commands are identified by position, so repeated names stay distinct', () => {
    const p = starterProject();
    const twins = { ...p, tracks: [...p.tracks, { ...p.tracks[0]! }], scenes: [...p.scenes, { ...p.scenes[0]! }] };
    const cmds = songCommands(songStore(twins));
    const ids = cmds.map((c) => c.id);
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every listed command gets a unique key, ids first, repeats of a label numbered', () => {
    const list: Command[] = [
      ...songCommands(songStore()),
      { group: 'FILE', label: 'Publish…', run: noop },
      { group: 'FILE', label: 'Publish…', run: noop },
      { group: 'EDIT', label: 'Publish…', run: noop },
    ];
    const keys = keyed(list).map((x) => x.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keyed([{ id: 'clip:1:2', group: 'CLIP', label: 'Clip ROOT · SUB', run: noop }])[0]!.key).toBe('clip:1:2');
    expect(keyed(list).map((x) => x.c)).toEqual(list);
  });
});

describe('nostr chords', () => {
  const ev = (code: string, o: Partial<KeyboardEvent> = {}) => ({ metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, code, ...o });

  it('⌘⇧D discovers, ⌘⇧P publishes, ⌘⇧U opens the queue; Ctrl works off the Mac', () => {
    expect(nostrChord(ev('KeyD'))).toBe('discover');
    expect(nostrChord(ev('KeyP'))).toBe('publish');
    expect(nostrChord(ev('KeyU'))).toBe('queue');
    expect(nostrChord(ev('KeyF'))).toBe('feed');
    expect(nostrChord(ev('KeyU', { metaKey: false, ctrlKey: true }))).toBe('queue');
  });

  it('⌘⇧Q is left to macOS (Log Out), and the chords need ⇧ and no ⌥', () => {
    expect(nostrChord(ev('KeyQ'))).toBeNull();
    expect(nostrChord(ev('KeyP', { shiftKey: false }))).toBeNull();
    expect(nostrChord(ev('KeyD', { altKey: true }))).toBeNull();
    expect(nostrChord(ev('KeyU', { metaKey: false }))).toBeNull();
  });

  it('the keyboard help lists ⌘⇧U, ⌘⇧P and ⌘⇧D, and no ⌘⇧Q', () => {
    const keys = KEYMAP.map((k) => k.keys);
    expect(keys).toEqual(expect.arrayContaining(['⌘⇧U', '⌘⇧P', '⌘⇧D']));
    expect(keys.some((k) => k.includes('⌘⇧Q'))).toBe(false);
    expect(KEYMAP.find((k) => k.keys === '⌘⇧U')!.does).toMatch(/queue/i);
  });
});
