import { expect, it, vi } from 'vitest';
import type { DeviceInfo } from '../src/audio/studio.ts';
import type { Hello } from '@wubl/protocol';
import { dispatch, editingSong } from './agent-dispatch.ts';

const local = 'sha256:' + 'af'.repeat(32);
const published = '33570:' + 'b'.repeat(64) + ':lead';

function greeting(transport?: Hello['transport']): Hello {
  return {
    type: 'hello', protocol: '0.4.0', name: 'Lead', role: 'instrument',
    params: [], pages: [], encodings: ['f32'], ...(transport ? { transport } : {}),
  };
}

function session(kind: string) {
  const s = editingSong();
  const live = new Map<string, DeviceInfo>();
  const legacy = greeting('legacy');
  for (const [track, id] of ['a', 'b'].entries()) {
    s.editTrack(track, t => ({ ...t, instrument: { id, kind, params: {} } }));
    live.set(id, { instanceId: id, kind, track, slot: 0, status: 'streaming', hello: track ? greeting('flow') : legacy });
  }
  s.clearHistory();
  s.devices = [...live.values()].map(d => ({ ...d }));
  vi.mocked(s.studio.deviceInfo).mockImplementation(id => live.get(id));
  Object.assign(s.studio, { helloOfKind: () => legacy });
  const describe = (track: number) => dispatch(s, 'describe_module', { track, chain: 0 });
  const read = () => dispatch(s, 'get_session', {});
  return { s, live, describe, read };
}

it('offers a source check only for the instance using the adapter, with no change to either track', async () => {
  const { s, describe, read } = session(local);
  const before = s.project;
  const guide = { transport: 'legacy', upgrade: expect.stringMatching(/get_module_source.*explicit consent/) };
  const out = await read();
  expect(out.result).toMatchObject({
    tracks: expect.arrayContaining([expect.objectContaining({ track: 1, instrument: expect.objectContaining(guide) })]),
  });
  expect(out.result).not.toHaveProperty('tracks.1.instrument.transport');
  expect(out.result).not.toHaveProperty('tracks.1.instrument.upgrade');
  const adapted = await describe(1);
  expect(adapted.result).toMatchObject(guide);
  expect(adapted.actions).toBeUndefined();
  const direct = await describe(2);
  expect(direct.result).toEqual({ module: local, title: 'Lead', role: 'instrument', params: [], pages: [] });
  expect(s.project).toBe(before);
  expect(s.history).toEqual([]);
});

it('preserves the published address and requests editable source instead of suggesting a patch', async () => {
  const { s, describe } = session(published);
  const bytes = vi.spyOn(s, 'moduleBytes');
  const install = vi.spyOn(s, 'loadBytes');
  const out = await describe(1);
  expect(out.result).toMatchObject({
    module: published, transport: 'legacy', upgrade: expect.stringMatching(/editable source.*signed original.*explicit consent/),
  });
  expect(out.actions).toBeUndefined();
  expect(bytes).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
  expect(s.project.tracks[0]!.instrument?.kind).toBe(published);
});

it('ignores stale snapshots and cached adapter hellos after stop, replacement, reload or unmount', async () => {
  const { s, live, describe, read } = session(local);
  const previous = live.get('a')!;
  const absent = async () => {
    const result = (await describe(1)).result;
    expect(result).not.toHaveProperty('transport');
    expect(result).not.toHaveProperty('upgrade');
    expect((await read()).result).not.toHaveProperty('tracks.0.instrument.upgrade');
  };
  live.set('a', { ...previous, status: 'stopped' });
  await absent();
  live.set('a', { ...previous, kind: published });
  await absent();
  live.set('a', { ...previous, hello: greeting() });
  await absent();
  live.set('a', { ...previous, status: 'loading', hello: null });
  await absent();
  live.delete('a');
  s.devices = [];
  await absent();
});
