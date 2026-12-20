import { expect, it, vi } from 'vitest';
import { Studio } from '../src/audio/studio.ts';

it('records ownership of direct keys and queues only events declined by the callback route', () => {
  const live = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  const scheduler = {
    frontier: 1024,
    project: { tracks: [{ instrument: { id: 'poly' } }] },
    live: vi.fn(),
    liveKeyDelivered: vi.fn(),
  };
  const studio: Pick<Studio, 'liveNote'> = Object.assign(Object.create(Studio.prototype), { scheduler, dsp: { live } });
  const attack = { kind: 'on', note: 60, vel: 0.6 } as const;
  const release = { kind: 'off', note: 60 } as const;
  const expression = { kind: 'data', data: { action: 'expression', note: 60, bend: 1, slide: 0, pressure: 0.5 } } as const;

  studio.liveNote(0, attack, 2);
  scheduler.frontier += 512;
  studio.liveNote(0, attack);
  studio.liveNote(0, expression);
  studio.liveNote(0, release);

  expect(live.mock.calls).toEqual([
    [0, 'poly', attack, 1024], [0, 'poly', attack, 1536],
    [0, 'poly', expression, 1536], [0, 'poly', release, 1536],
  ]);
  expect(scheduler.live).toHaveBeenCalledExactlyOnceWith(0, attack, 2);
  expect(scheduler.liveKeyDelivered.mock.calls).toEqual([[0, attack], [0, release]]);
});
