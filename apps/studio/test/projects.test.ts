import { describe, expect, it } from 'vitest';
import { emptyProject } from '@wubl/engine';
import { Library, memoryKV, when } from '../src/projects.ts';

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
