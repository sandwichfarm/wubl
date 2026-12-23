import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyProject, type Project } from '@wubl/engine';
import { toFile } from '../src/agent/conversation-file.ts';
import {
  downloadProject, library, openId, openSongFile, savedNote, setAddressCopies,
  setSongConversations, shareProject, syncOpen,
} from '../src/library.ts';
import {
  listLocalModules, loadAddressCopy, loadLocalModule, saveAddressCopy, saveLocalModule,
} from '../src/modules.ts';
import { unpackSong } from '../src/song-file.ts';
import { listProjects, loadProject } from '../src/persist.ts';
import type { Store } from '../src/state.svelte.ts';

const download = vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  return vi.fn<(file: Blob, name: string) => void>();
});
vi.mock('../src/persist.ts', async original => {
  const { memoryKV } = await import('../src/projects.ts');
  return { ...await original<typeof import('../src/persist.ts')>(), idbKV: memoryKV(), downloadBlob: download };
});

beforeEach(() => {
  const keys = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => keys.get(key) ?? null,
    setItem: (key: string, value: string) => keys.set(key, value),
    removeItem: (key: string) => keys.delete(key),
  });
});

afterEach(async () => {
  for (const project of await library.list()) await library.remove(project.id);
  download.mockClear();
  setSongConversations(null);
  setAddressCopies(async () => null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const address = 'naddr1qqxnzdesxqmnxvpexqunzvpcqyt8wumn8ghj7un9d3shjtnwdaehgu3wvfskueqzyp3x7tn0wfn';
const html = '<!doctype html><title>Pad</title>';
const bytes = new TextEncoder().encode(html);
const hash = createHash('sha256').update(bytes).digest('hex');
const copy = { title: 'Pad', event: { kind: 35128, tags: [['x', hash, '/index.html']] }, blobs: new Map([[hash, bytes]]) };

/** IndexedDB reads complete asynchronously. A failing request must leave session copies usable. */
function databaseReads(rows: Map<string, unknown>) {
  let failing = false;
  function read(result: unknown) {
    const req = { result, onsuccess: () => undefined, onerror: () => undefined, error: new Error('transaction failed') };
    queueMicrotask(() => failing ? req.onerror() : req.onsuccess());
    return req;
  }
  const store = { get: (k: string) => read(rows.get(k)), getAllKeys: () => read([...rows.keys()]) };
  const db = { transaction: () => ({ objectStore: () => store }) };
  vi.stubGlobal('indexedDB', { open() {
    const req = { result: db, onsuccess: () => undefined };
    queueMicrotask(() => req.onsuccess());
    return req;
  } });
  return () => { failing = true; };
}

it('keeps the autosave accessible but out of the named project list and tolerates a failed read', async () => {
  const project = emptyProject('Scratch');
  const fail = databaseReads(new Map([['z', project], ['current', project], ['a', project]]));
  expect(await listProjects()).toEqual(['a', 'z']);
  expect((await loadProject())?.name).toBe('Scratch');
  fail();
  expect(await loadProject('a')).toBeNull();
  await expect(listProjects()).rejects.toThrow('transaction failed');
});

it('separates local module versions from address copies and retains loaded entries through a read failure', async () => {
  const kind = 'sha256:' + hash;
  const fail = databaseReads(new Map<string, unknown>([
    [kind, { title: 'Pad', html }], ['address:' + address, copy], ['address:bad', { event: {}, blobs: {} }],
  ]));
  const kinds = await listLocalModules();
  expect(kinds).toContain(kind);
  expect(kinds.some(k => k.startsWith('address:'))).toBe(false);
  expect(await loadAddressCopy('bad')).toBeNull();
  expect(await loadLocalModule(kind)).toMatchObject({ html });
  expect(await loadAddressCopy('nostr:' + address)).toEqual(copy);
  fail();
  expect(await loadAddressCopy('absent')).toBeNull();
  expect(await loadLocalModule('sha256:' + 'b'.repeat(64))).toBeNull();
  expect(await listLocalModules()).toContain(kind);
  expect(await loadAddressCopy(address)).toEqual(copy);
});

it('shares a zip of available session modules even if persistence and the second address fail', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('indexedDB', { open: () => { throw new DOMException('private session', 'SecurityError'); } });
  const clipboard = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { writeText: clipboard } });
  const local = '<!doctype html><title>Filter</title>';
  const kind = 'sha256:' + createHash('sha256').update(local).digest('hex');
  await saveLocalModule(kind, { title: 'Filter', html: local });
  await saveAddressCopy(address, copy);
  expect(warning).toHaveBeenCalledTimes(2);
  const missing = 'nevent1qqmissing';
  const p = emptyProject('Dub mix');
  const effects = [kind, address, missing].map((kind, i) => ({ id: 'fx-' + i, kind, params: {} }));
  const project = { ...p, masterEffects: effects };
  setAddressCopies(async a => {
    if (a === missing) throw new Error('offline');
    return loadAddressCopy(a);
  });
  expect(await shareProject(project)).toBe('modules');
  expect(clipboard).not.toHaveBeenCalled();
  const [file, name] = download.mock.calls[0]!;
  expect(name).toBe('Dub-mix.wubl.zip');
  const opened = unpackSong(new Uint8Array(await file.arrayBuffer()));
  expect(opened.modules.get(kind)?.html).toBe(local);
  expect(opened.addresses.get(address)?.blobs.get(hash)).toEqual(bytes);
  expect(opened.skipped.addresses).toEqual([missing]);
  const result = await downloadProject(project);
  expect(result.missing).toEqual([missing]);
  expect(savedNote(result)).toContain('with 2 modules · 1 is not on this machine');
});

it('clears a stale open-project pointer and downloads the current JSON if clipboard access is refused', async () => {
  localStorage.setItem('wubl.openProject', 'deleted');
  const project = emptyProject('Night bus');
  expect(await syncOpen(project)).toBe(false);
  expect(openId()).toBeNull();
  const writeText = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  expect(await shareProject(project)).toBe('download');
  expect(writeText).toHaveBeenCalledExactlyOnceWith(JSON.stringify(project));
  const [file, name] = download.mock.calls[0]!;
  expect(name).toBe('Night-bus.wubl.json');
  expect(file.type).toBe('application/json');
  expect(JSON.parse(await file.text())).toMatchObject({ name: 'Night bus' });
});

it.each([false, true])('restores conversations to the newly opened project and tolerates a full conversation store (%s)', async fail => {
  const project = emptyProject('Late shift');
  const conversation = toFile({ title: 'Bass edit', created: 1, updated: 2, projectName: project.name }, {
    entries: [{ kind: 'user', text: 'Reduce the bass' }], history: [], requests: [],
  });
  const keep = vi.fn(async () => {
    if (fail) throw new Error('quota exceeded');
    return 1;
  });
  setSongConversations({ collect: async () => [conversation], keep });
  const file = await downloadProject(project, { conversationsOf: null });
  expect(savedNote(file)).toContain('1 agent conversation');
  const store = Object.assign({} as Store, {
    project: emptyProject('Before'),
    keepSongParts: async () => ({ refused: [] }),
    replaceProject: (next: Project) => { store.project = next; },
  });
  const result = await openSongFile(store, file.bytes);
  expect(keep).toHaveBeenCalledWith(
    [expect.objectContaining({ title: 'Bass edit' })],
    { id: result.project.id, name: project.name },
  );
  expect(result.conversations).toBe(fail ? 0 : 1);
  expect(openId()).toBe(result.project.id);
  expect(store.project.name).toBe(project.name);
});
