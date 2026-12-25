import { afterEach, expect, it, vi } from 'vitest';
import { emptyProject } from '@wubl/engine';
import { BLOCK, Studio } from '../src/audio/studio.ts';

// Replay clock messages through the Studio and scheduler without opening an
// audio device. The reference traces also run on the 7023da4 implementation.
function fixture() {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('AudioContext', class { outputLatency = .015; });
  const studio = new Studio(emptyProject(), {} as HTMLElement);
  const send = vi.spyOn(studio.audio, 'send').mockImplementation(() => {});
  const next = vi.spyOn(studio.scheduler, 'next');
  const starts = () => next.mock.results.map(call => call.value.t0);
  return { studio, send, starts };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('skips late blocks using the locked lead, including beyond a 32-bit sample clock', () => {
  const { studio, send, starts } = fixture();
  const base = 2 ** 36;
  expect(studio.leadFrames).toBe(2432);
  studio.horizonLock = 20;
  expect(studio.leadFrames).toBe(1472);
  expect(studio.liveLatencyMs).toBe(46);
  studio.scheduler.play();
  studio.scheduler.frontier = base;
  studio['onAudio']({ t:'clock', frame:base + 4 * BLOCK });
  expect(starts()).toEqual([base + 6 * BLOCK]);
  expect(studio.skippedBlocks).toBe(6);
  expect(send).toHaveBeenCalledWith({ t:'quiet', until:base + 7 * BLOCK });
  studio.horizonLock = null;
  studio['onAudio']({ t:'clock', frame:base + 4 * BLOCK });
  expect(starts()).toEqual([6, 7, 8].map(i => base + i * BLOCK));
  expect(studio.skippedBlocks).toBe(6);
});

it('keeps the native clock authoritative across an output restart and stopped tails', () => {
  const { studio, send, starts } = fixture();
  Object.assign(studio.audio, { native:true });
  studio.scheduler.play();
  studio.horizonLock = 20;
  studio['onAudio']({ t:'restarted', frame:4 * BLOCK, message:'ready', driver:'test' });
  expect(send).toHaveBeenCalledWith({ t:'horizon', ms:20 });
  studio['onAudio']({ t:'clock', frame:4 * BLOCK, horizon:70, restart:5 * BLOCK, target:8 * BLOCK });
  expect(starts()).toEqual([5, 6, 7].map(i => i * BLOCK));
  expect(studio.horizonMs).toBe(70);
  expect(studio.skippedBlocks).toBe(5);
  expect(send).toHaveBeenCalledWith({ t:'quiet', until:6 * BLOCK });
  studio.scheduler.stop();
  studio['onAudio']({ t:'clock', frame:10 * BLOCK, restart:12 * BLOCK, target:13 * BLOCK });
  expect(starts()).toEqual([5, 6, 7, 12].map(i => i * BLOCK));
  expect(studio.skippedBlocks).toBe(5);
  expect(studio.lostBlocks).toBe(0);
});

it('consumes export meters without reporting offline misses or reusing the old clock cooldown', () => {
  const { studio } = fixture();
  studio.audibleFrame = 20 * BLOCK;
  studio['observeStarvation'](0, [1, 2]);
  studio.exporting = true;
  studio['observeStarvation'](200, [8, 4]);
  studio.exporting = false;
  studio.audibleFrame = 0;
  studio['observeStarvation'](300, [0, 5]);
  expect(studio.xruns).toBe(4);
  expect(studio.horizonMs).toBe(60);
  expect(studio['starveLog']).toEqual([{ at:0, rings:[1, 2] }, { at:300, rings:[0, 1] }]);
});

it('limits a single clock to 64 plans and picks up on the next clock', () => {
  const { studio, starts } = fixture();
  const clock = { t:'clock', frame:0, target:80 * BLOCK } as const;
  studio['onAudio'](clock);
  expect(starts()).toHaveLength(64);
  studio['onAudio'](clock);
  expect(starts()).toEqual(Array.from({ length:80 }, (_, i) => i * BLOCK));
});
