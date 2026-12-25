import { afterEach, beforeEach, vi } from 'vitest';
import { emptyProject } from '@wubl/engine';
import { Store } from '../src/state.svelte.ts';

// Exercise the real history, guards and tool dispatch without opening audio devices or saving a song.
vi.mock('../src/audio/studio.ts', async (original) => ({
  ...await original<typeof import('../src/audio/studio.ts')>(),
  Studio: class {
    audio = { native: false };
    scheduler = { setBpm: vi.fn(), setRecording: vi.fn(), panic: vi.fn(), reorderTracks: vi.fn() };
    setProject = vi.fn();
    syncDevices = vi.fn();
    holdFrozen = vi.fn();
    renderBuffers = vi.fn();
    deviceInfo = vi.fn();
    chainLatency = () => 0;
    subscribe = vi.fn();
  },
}));
vi.mock('../src/samples.ts', async original => ({
  ...await original<typeof import('../src/samples.ts')>(),
  onSamplesChanged: vi.fn(),
  sampleInfo: vi.fn(),
}));

// Vitest loads the store without Svelte's rune transform. Keep derived fields
// lazy so history reflects edits, undo and rollback after construction.
class Derived {
  constructor(readonly read: () => unknown) {}
}

beforeEach(() => {
  const identity = (value: unknown) => value;
  vi.stubGlobal('$state', Object.assign(identity, { raw: identity }));
  vi.stubGlobal('$derived', { by: (read: () => unknown) => new Derived(read) });
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('window', { setTimeout: vi.fn(), addEventListener: vi.fn() });
  vi.stubGlobal('requestAnimationFrame', vi.fn());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

export function song() {
  const store = new Store(emptyProject(), {} as HTMLElement);
  for (const [key, value] of Object.entries(store)) {
    if (value instanceof Derived) Object.defineProperty(store, key, { get: value.read });
  }
  return store;
}
