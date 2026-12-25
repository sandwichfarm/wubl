import { afterEach, expect, it, vi } from 'vitest';
import { emptyArrangement, emptyClip, emptyProject, RETURN_A, TICKS_PER_BAR } from '@wubl/engine';
import { plan, settled } from '../src/ears.ts';
import { song } from './agent-session.ts';

vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => null }));

afterEach(() => { vi.useRealTimers(); });

it('plans partial first and last bars for a named section and keeps the separate loop boundaries', () => {
  const bar = TICKS_PER_BAR;
  const section = { id: 'out', name: 'Outro', startTick: bar / 2, lengthTicks: bar * 2 };
  const loop = { on: true, startTick: bar, endTick: bar * 3 };
  const project = {
    ...emptyProject(), context: { sections: [section] }, arrangement: { ...emptyArrangement(), loop },
  };
  expect(plan({ project }, { kind: 'section', name: 'OUTRO' })).toMatchObject({
    label: 'Outro', tempo: true, what: { startTick: bar / 2, endTick: bar * 2.5 },
    ticks: [bar / 2, bar, 2 * bar, 2.5 * bar],
  });
  expect(plan({ project }, { kind: 'loop' })).toMatchObject({
    label: 'loop', what: { startTick: bar, endTick: 3 * bar }, ticks: [bar, 2 * bar, 3 * bar],
  });
  expect(() => plan({ project }, { kind: 'section', name: 'Verse' })).toThrow(/no section "Verse"/);
});

it('reports only devices still loading at the render deadline and releases a later wait when they start', async () => {
  const store = song();
  vi.useFakeTimers();
  const ids = ['one', 'two'];
  store.devices = ids.map((instanceId, track) => ({ instanceId, track, status: 'loading', hello: null, slot: 0, kind: 'poly' }));
  const first = settled(store, 80);
  await vi.advanceTimersByTimeAsync(60);
  store.devices[0]!.status = 'streaming';
  await vi.advanceTimersByTimeAsync(60);
  expect(await first).toEqual(['two']);
  const retry = settled(store, 80);
  store.devices[1]!.status = 'streaming';
  await vi.advanceTimersByTimeAsync(60);
  expect(await retry).toEqual([]);
});

it('passes the publish mix and selected return through a single export with the same tail and progress', async () => {
  const store = song();
  const { connectPublishRender } = await import('../src/publish-render.ts');
  const { releaseAudio } = await import('../src/nostr/release-audio.svelte.ts');
  const disconnect = connectPublishRender(store);
  try {
    const source = store.project.tracks[0]!;
    const synth = { id: 'lead', kind: 'poly', params: {} };
    const track = { ...source, name: 'Lead', instrument: synth, slots: source.slots.with(0, emptyClip()), sends: [{ db: -6 }] };
    store.project = { ...store.project, tracks: store.project.tracks.with(0, track) };
    const renderer = releaseAudio.renderer!;
    expect(renderer.project()).toBe(store.project);
    expect(releaseAudio.sources).toEqual([{ track: 0, name: 'Lead' }, { track: RETURN_A, name: 'return A' }]);

    const mix = new Blob(['mix'], { type: 'audio/wav' });
    const stem = new Blob(['return'], { type: 'audio/wav' });
    const exportStems = vi.fn<typeof store.studio.exportStems>(async (_what, _tail, _tracks, progress) => {
      progress?.(0.5);
      progress?.(1);
      return [mix, stem];
    });
    const exportWav = vi.fn<typeof store.studio.exportWav>().mockResolvedValue(mix);
    Object.assign(store.studio, { exportWav, exportStems });
    const progress = vi.fn();
    const files = await renderer.render([RETURN_A], progress);
    expect(files.mix).toBe(mix);
    expect(files.stems).toHaveLength(1);
    expect(files.stems[0]!.track).toBe(RETURN_A);
    expect(files.stems[0]!.blob).toBe(stem);
    expect(progress.mock.calls).toEqual([[0.5], [1]]);
    expect(exportStems).toHaveBeenCalledExactlyOnceWith(
      [{ row: 0, lengthTicks: 2 * TICKS_PER_BAR }], 2, [RETURN_A], expect.any(Function), true, expect.any(Object),
    );
    expect(exportWav).not.toHaveBeenCalled();
    const onlyMix = await renderer.render([], progress);
    expect(onlyMix.mix).toBe(mix);
    expect(onlyMix.stems).toEqual([]);
    expect(exportWav.mock.calls[0]![1]).toBe(2);
    expect(store.exportProgress).toBeNull();
  } finally {
    disconnect();
  }
  expect(releaseAudio.renderer).toBeNull();
});
