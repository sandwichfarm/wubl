import { describe, expect, it } from 'vitest';
import { emptyArrangement, emptyClip, emptyProject, newRegion } from '@wubl/engine';
import { Library, memoryKV, sortProjects, tagCounts, when } from '../src/projects.ts';

function lib() {
  let t = 1_000;
  let n = 0;
  const kv = memoryKV();
  return { kv, lib: new Library(kv, () => (t += 1000), () => `id${++n}`) };
}

describe('projects library', () => {
  it('creates, lists newest first and searches names and version labels', async () => {
    const { lib: l } = lib();
    const a = await l.create(emptyProject('acid sketch'));
    const b = await l.create(emptyProject('late tram home'));
    expect((await l.list()).map((p) => p.name)).toEqual(['late tram home', 'acid sketch']);
    await l.saveVersion(a.id, emptyProject('acid sketch'), 'before the drop');
    expect((await l.list()).map((p) => p.id)).toEqual([a.id, b.id]);
    expect((await l.list('TRAM')).map((p) => p.id)).toEqual([b.id]);
    expect((await l.list('drop')).map((p) => p.id)).toEqual([a.id]);
    expect(await l.list('nothing')).toEqual([]);
  });

  it('numbers versions, keeps each song and restores it', async () => {
    const { lib: l } = lib();
    const p = emptyProject('song');
    const m = await l.create(p);
    const v1 = await l.saveVersion(m.id, { ...p, bpm: 100 }, 'first groove');
    const v2 = await l.saveVersion(m.id, { ...p, bpm: 130 }, '  ');
    expect([v1.n, v2.n, v2.label]).toEqual([1, 2, 'version 2']);
    expect((await l.get(m.id))!.versions.map((v) => v.n)).toEqual([2, 1]);
    expect((await l.loadVersion(m.id, 1))!.bpm).toBe(100);
    expect((await l.load(m.id))!.bpm).toBe(130);
    expect(await l.loadVersion(m.id, 9)).toBeNull();
  });

  it('duplicates as a fork without versions, with a free name', async () => {
    const { lib: l } = lib();
    const m = await l.create(emptyProject('song'));
    await l.saveVersion(m.id, emptyProject('song'), 'x');
    const d1 = await l.duplicate(m.id);
    const d2 = await l.duplicate(m.id);
    expect([d1.name, d2.name, d1.versions.length]).toEqual(['song copy', 'song copy 2', 0]);
    expect((await l.load(d1.id))!.name).toBe('song copy');
  });

  it('renames the project and its song, refuses a blank name', async () => {
    const { lib: l } = lib();
    const m = await l.create(emptyProject('old'));
    await l.rename(m.id, '  new   name ');
    expect((await l.get(m.id))!.name).toBe('new name');
    expect((await l.load(m.id))!.name).toBe('new name');
    await expect(l.rename(m.id, '   ')).rejects.toThrow();
  });

  it('deletes a project with its versions', async () => {
    const { kv, lib: l } = lib();
    const m = await l.create(emptyProject('gone'));
    await l.saveVersion(m.id, emptyProject('gone'));
    await l.remove(m.id);
    expect(await l.list()).toEqual([]);
    expect(await kv.keys('versions')).toEqual([]);
    await expect(l.remove(m.id)).rejects.toThrow();
  });

  it('adopts songs saved under a key before metadata, and never lists the autosave', async () => {
    const { kv, lib: l } = lib();
    await kv.put('projects', 'current', emptyProject('autosave'));
    await kv.put('projects', 'old-key', emptyProject('old song'));
    await kv.put('projects', 'junk', { not: 'a project' });
    expect((await l.list()).map((p) => [p.id, p.name])).toEqual([['old-key', 'old song']]);
    expect(await l.get('current')).toBeNull();
  });

  it('formats times as the panel shows them', () => {
    const now = new Date(2026, 11, 15, 12, 0).getTime();
    expect(when(new Date(2026, 11, 15, 10, 21).getTime(), now)).toBe('10:21');
    expect(when(new Date(2026, 11, 14, 23, 0).getTime(), now)).toBe('yesterday');
    expect(when(new Date(2026, 11, 12, 9, 0).getTime(), now)).toBe('dec 12');
  });
});

describe('project info in the library', () => {
  it('sorts by creation date, case-insensitive title and song length without reordering recent projects', async () => {
    const { lib: l } = lib();
    function arranged(name: string, bars: number) {
      const p = emptyProject(name);
      const clip = emptyClip('Loop', bars), t = p.tracks[0]!;
      const a = emptyArrangement(p.tracks.length);
      return {
        ...p, tracks: p.tracks.with(0, { ...t, slots: t.slots.with(0, clip) }),
        arrangement: { ...a, lanes: a.lanes.with(0, [newRegion(0, 0, clip.lengthTicks)]) },
      };
    }
    const first = await l.create(arranged('Bass', 8));
    const sketch = await l.create(emptyProject('air'));
    const last = await l.create(arranged('Outro', 16));
    await l.save(first.id, arranged('Bass', 8));
    const projects = await l.list();
    expect(sortProjects(projects, 'created').map(p => p.id)).toEqual([last.id, sketch.id, first.id]);
    expect(sortProjects(projects, 'name').map(p => p.id)).toEqual([sketch.id, first.id, last.id]);
    expect(sortProjects(projects, 'length').map(p => p.id)).toEqual([last.id, first.id, sketch.id]);
    expect(projects.map(p => p.id)).toEqual([first.id, last.id, sketch.id]);
  });

  it('keeps a copy of the info and the song facts, refreshed on save', async () => {
    const { lib: l } = lib();
    const m = await l.create({ ...emptyProject('a'), meta: { tags: ['lofi'], authors: ['ana'] } });
    expect(m.tags).toEqual(['lofi']);
    expect(m.facts?.bpm).toBe(124);
    const s = await l.save(m.id, { ...emptyProject('a'), bpm: 90, meta: { tags: ['dnb'] } });
    expect([s.tags, s.facts?.bpm]).toEqual([['dnb'], 90]);
    // The song is stamped with its birth, and a save keeps it.
    expect((await l.load(m.id))!.meta?.created).toBe(m.created);
  });

  it('filters by query (tags, authors), tags and bpm', async () => {
    const { lib: l } = lib();
    const a = await l.create({ ...emptyProject('a'), bpm: 80, meta: { tags: ['lofi', 'night'], authors: ['ana'] } });
    const b = await l.create({ ...emptyProject('b'), bpm: 170, meta: { tags: ['dnb'] } });
    const c = await l.create({ ...emptyProject('c'), bpm: 84, meta: { tags: ['lofi'] } });
    const ids = async (f: Parameters<typeof l.list>[0]) => (await l.list(f)).map((p) => p.id).sort();
    expect(await ids('night')).toEqual([a.id]);
    expect(await ids('ANA')).toEqual([a.id]);
    expect(await ids({ tags: ['lofi'] })).toEqual([a.id, c.id].sort());
    expect(await ids({ tags: ['lofi', 'night'] })).toEqual([a.id]);
    expect(await ids({ bpm: [160, 180] })).toEqual([b.id]);
    expect(tagCounts(await l.list())).toEqual([{ tag: 'lofi', count: 2 }, { tag: 'dnb', count: 1 }, { tag: 'night', count: 1 }]);
    expect(sortProjects(await l.list(), 'bpm').map((p) => p.name)).toEqual(['a', 'c', 'b']);
  });

  it('fills in the copy for an entry saved before it existed', async () => {
    const { kv, lib: l } = lib();
    await kv.put('projects', 'old', { ...emptyProject('old'), bpm: 101 });
    await kv.put('meta', 'old', { id: 'old', name: 'old', created: 1, updated: 2, versions: [] });
    const m = await l.get('old');
    expect([m?.facts?.bpm, m?.created]).toEqual([101, 1]);
  });

  it('a duplicate is a new song with its own birth date', async () => {
    const { lib: l } = lib();
    const m = await l.create({ ...emptyProject('a'), meta: { tags: ['x'] } });
    const d = await l.duplicate(m.id);
    const song = await l.load(d.id);
    expect(song?.meta?.tags).toEqual(['x']);
    expect(song?.meta?.created).toBe(d.created);
    expect(d.created).not.toBe(m.created);
  });
});
