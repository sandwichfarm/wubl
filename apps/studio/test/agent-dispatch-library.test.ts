import { expect, it, vi } from 'vitest';
import { dispatch, editingSong, runTool } from './agent-dispatch.ts';
import { library } from '../src/library.ts';
import { Library, memoryKV } from '../src/projects.ts';

vi.mock('../src/midi-map.ts', async original => {
  const api = await original<typeof import('../src/midi-map.ts')>();
  return { ...api, midiMap: new api.MidiMap(null) };
});

it('lists versions by project id without loading that song', async () => {
  const s = editingSong();
  const before = s.project;
  const id = 'second-mix';
  const at = Date.UTC(2025, 0, 17);
  const get = vi.spyOn(library, 'get').mockResolvedValue({
    id, name: 'Mix', created: at, updated: at, versions: [{ n: 1, label: 'Before overdub', at }],
  });
  const reply = await dispatch(s, 'projects', { action: 'list_versions', id });
  expect(get).toHaveBeenCalledWith(id);
  expect(reply.result).toMatchObject({
    id, open: false, versions: [{ version: 1, label: 'Before overdub', at: '2025-01-17T00:00:00.000Z' }],
  });
  expect(s.project).toBe(before);
});

it('renames a stored project without switching songs and makes a live rename undoable', async () => {
  const s = editingSong();
  const before = s.project;
  const saved = new Library(memoryKV());
  const current = await saved.create(before);
  const other = await saved.create(before, 'Other take');
  vi.spyOn(library, 'get').mockImplementation(id => saved.get(id));
  vi.spyOn(library, 'rename').mockImplementation((id, name) => saved.rename(id, name));
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'wubl.openProject' ? current.id : null });
  const rename = async (id: string, name: string) => (await dispatch(s, 'projects', { action: 'rename', id, name })).result;
  expect(await rename(other.id, 'Alt mix')).toMatchObject({ renamed: { id: other.id, open: false, name: 'Alt mix' } });
  expect((await saved.load(other.id))?.name).toBe('Alt mix');
  expect(s.project).toBe(before);
  expect(s.undoCount).toBe(0);
  expect(await rename(current.id, 'Final  mix')).toMatchObject({ renamed: { id: current.id, open: true, name: 'Final mix' } });
  expect(s.project.name).toBe('Final mix');
  expect((await saved.load(current.id))?.name).toBe(s.project.name);
  s.undo();
  expect(s.project).toBe(before);
});

it('finds a loaded instrument by its title while its preset list is still unavailable', async () => {
  const s = editingSong();
  const address = '33570:' + 'd'.repeat(64) + ':sea';
  s.loaded = [{ address, title: 'Seashell', role: 'instrument' }];
  Object.assign(s.studio, { helloOfKind: () => undefined });
  const reply = await dispatch(s, 'presets', { action: 'search', query: 'seashell' });
  expect(reply.result).toMatchObject({ results: [{ kind: address, module: 'Seashell', role: 'instrument' }] });
});

it('requires a MIDI source and can map and clear a single transport shortcut without playing', async () => {
  const s = editingSong();
  const action = { action: 'map', target: 'play' };
  expect(await runTool(s, 'midi_map', action)).toMatchObject({ ok: false, error: expect.stringContaining('map needs cc or note') });
  const mapped = await dispatch(s, 'midi_map', { ...action, note: 49, channel: 2 });
  expect(mapped.result).toMatchObject({ mappings: [{ source: 'note', number: 49, channel: 2, target: { target: 'play' } }] });
  expect((await dispatch(s, 'midi_map', { action: 'clear', note: 49 })).result).toMatchObject({ mappings: [] });
  expect(s.playing).toBe(false);
});

it('rejects unsupported setting operations without modifying the current value', async () => {
  const s = editingSong();
  const id = 'audio.count_in';
  const get = async () => (await dispatch(s, 'settings', { action: 'get', id })).result;
  const before = await get();
  expect(await runTool(s, 'settings', { action: 'reset', id })).toMatchObject({ ok: false, error: 'action must be list, get or set' });
  expect(await get()).toEqual(before);
});
