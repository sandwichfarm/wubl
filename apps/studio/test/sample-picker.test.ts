import { afterEach, expect, it, vi } from 'vitest';
import { emptyProject } from '@wubl/engine';
import { getSample } from '../src/samples.ts';
import type { Store } from '../src/state.svelte.ts';
import { importFiles, peaksOf, picked, pickSample, previewSample, registerPicker, stopPreview } from '../src/ui/audio-ui.ts';

vi.mock('../src/samples.ts', () => ({ getSample: vi.fn() }));
vi.mock('../src/library.ts', () => ({ openedNote: vi.fn(), openSongFile: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const file = (name: string) => new File([new Uint8Array([0])], name);

function pickerStore(importSample: Store['importSample']): Store {
  const project = emptyProject();
  const store: Partial<Store> = {
    importSample, flash: vi.fn(), project: { ...project, scenes: project.scenes.slice(0, 3) },
  };
  return store as Store;
}

it('continues down the track that accepted the first sample and keeps its last placement on failure', async () => {
  const clips = ['one.wav', 'two.wav', 'bad.wav', 'later.wav'].map(file);
  const importSample = vi.fn()
    .mockResolvedValueOnce({ ok: true, track: 4, slot: 1 })
    .mockResolvedValueOnce({ ok: true, track: 4, slot: 2 })
    .mockRejectedValueOnce(new Error('invalid header'));
  const store = pickerStore(importSample);
  const start = { track: 2, slot: 1 };
  expect(await importFiles(store, clips, start)).toEqual({ track: 4, slot: 2 });
  expect(importSample.mock.calls).toEqual([
    [clips[0], start], [clips[1], { track: 4, slot: 2 }], [clips[2], { track: 4, slot: 2 }],
  ]);
  expect(store.flash).toHaveBeenCalledExactlyOnceWith('invalid header');
});

it('uses a picker destination once and clears the input so the same file can be selected again', () => {
  const audio = file('voice.AIFF');
  const picker = { click: vi.fn(), files: [file('notes.txt'), audio], value: 'voice.AIFF' };
  const importSample = vi.fn().mockResolvedValue({ ok: false });
  const store = pickerStore(importSample);
  const target = { track: 3, slot: 6 };
  registerPicker(picker as never);
  pickSample(target);
  expect(picker.click).toHaveBeenCalledOnce();
  picked(store, picker as never);
  expect(picker.value).toBe('');
  picked(store, picker as never);
  expect(importSample.mock.calls).toEqual([[audio, target], [audio, undefined]]);
});

it('shares a pending peak calculation, retries missing media and retains a successful stereo downmix', async () => {
  vi.mocked(getSample).mockResolvedValueOnce(null).mockResolvedValueOnce(Float32Array.of(1, -1, 0.5, 1, -1, 0));
  const pending = peaksOf('loop');
  expect(peaksOf('loop')).toBe(pending);
  expect(await pending).toBeNull();
  const loaded = peaksOf('loop');
  expect(await loaded).toEqual(Float32Array.of(0, 0, 0, 0.75, -0.5, 0));
  expect(peaksOf('loop')).toBe(loaded);
  expect(getSample).toHaveBeenCalledTimes(2);
});

it('previews stereo at 48 kHz, stops the previous voice and tolerates an already ended source', async () => {
  class PreviewVoice {
    buffer?: ReturnType<typeof makeBuffer>;
    connect = vi.fn();
    start = vi.fn();
    stop = vi.fn();
  }
  const voices: PreviewVoice[] = [];
  function makeBuffer(_count: number, length: number, rate: number) {
    const channels = [new Float32Array(length), new Float32Array(length)];
    return { rate, channels, getChannelData: (n: number) => channels[n]! };
  }
  const destination = {};
  const resume = vi.fn();
  vi.stubGlobal('AudioContext', class {
    destination = destination;
    resume = resume;
    createBuffer = makeBuffer;
    createBufferSource() {
      const voice = new PreviewVoice();
      voices.push(voice);
      return voice;
    }
  });
  vi.mocked(getSample).mockResolvedValueOnce(null)
    .mockResolvedValueOnce(Float32Array.of(1, 0.5, -0.25, 0))
    .mockResolvedValueOnce(Float32Array.of(0, 1));
  expect(await previewSample('gone')).toBe(false);
  expect(voices).toHaveLength(0);
  expect(await previewSample('first')).toBe(true);
  const first = voices[0]!;
  expect(first.buffer?.rate).toBe(48000);
  expect(first.buffer?.channels).toEqual([Float32Array.of(1, -0.25), Float32Array.of(0.5, 0)]);
  expect(first.connect).toHaveBeenCalledWith(destination);
  expect(first.start).toHaveBeenCalledOnce();
  first.stop.mockImplementation(() => { throw new Error('ended'); });
  expect(await previewSample('second')).toBe(true);
  expect(first.stop).toHaveBeenCalledOnce();
  stopPreview();
  stopPreview();
  expect(voices[1]!.stop).toHaveBeenCalledOnce();
  expect(resume).toHaveBeenCalledTimes(2);
});
