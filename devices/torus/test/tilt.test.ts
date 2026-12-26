import { expect, it, vi } from 'vitest';
import { CavityWorld } from '../src/instrument/cavity.ts';
import { deviceGravity } from '../src/instrument/motion.ts';
import { torusBody, torusScene, type TorusSnapshot } from '../src/performance.ts';
import { TorusPlayer } from '../src/player.ts';
import { changesBetween } from '../src/record.ts';
import { bindTilt } from '../src/tilt.ts';

const sample = { type: 'motion', status: 'sample', frame: 1057, beta: 32, gamma: 18, angle: 90 } as const;

it('ignores denied, duplicate and reordered samples and stamps only the next sampled movement', () => {
  const update = vi.fn();
  const orient = vi.fn();
  const tilt = bindTilt(orient, update);
  tilt.receive({ type: 'motion', status: 'denied' });
  tilt.receive(sample);
  expect(update).toHaveBeenLastCalledWith('denied', expect.stringContaining('browser settings'));
  tilt.receive({ type: 'motion', status: 'unavailable' });
  expect(update).toHaveBeenLastCalledWith('unavailable', expect.stringContaining('isn’t available'));
  expect(orient).not.toHaveBeenCalled();
  tilt.receive({ type: 'motion', status: 'on' });
  tilt.receive(sample);
  tilt.receive(sample);
  tilt.receive({ ...sample, frame: 8 });
  expect(orient.mock.calls).toEqual([[32, 18, 90]]);
  expect(tilt.stamp(false)).toEqual({});
  expect(tilt.stamp(true)).toEqual({ frame: 1057 });
  expect(tilt.stamp(true)).toEqual({});
  tilt.receive({ ...sample, frame: 2123 });
  tilt.receive({ type: 'motion', status: 'off' });
  expect(tilt.stamp(true)).toEqual({});
  expect(update).toHaveBeenLastCalledWith('off', '');
});

it('replays a recorded tilt at its sample across unrelated block sizes without sensor permission', async () => {
  await CavityWorld.prepare();
  const initial: TorusSnapshot = { action: 'snapshot', scene: torusScene(), bodies: [torusBody()] };
  const changed = structuredClone(initial);
  const tilt = bindTilt((beta, gamma, angle) => {
    const { x, y, z } = deviceGravity(beta, gamma, angle, 9.2);
    Object.assign(changed.scene, { gx: x, gy: y, gz: z });
  }, vi.fn());
  tilt.receive({ type: 'motion', status: 'on' });
  tilt.receive(sample);
  const recording = { changes: changesBetween(initial, changed, true), ...tilt.stamp(true) };
  expect(recording.changes.map(c => c.action)).toEqual(['scene']);
  const saved = JSON.stringify(recording);
  expect(saved).not.toMatch(/beta|gamma|permission|status/);
  tilt.receive({ type: 'motion', status: 'off' });
  function replay(block: number, withTilt: boolean) {
    const take: typeof recording = JSON.parse(saved);
    const player = new TorusPlayer(48000);
    const audio = new Float32Array(24000 * 2);
    player.command(initial);
    const at = take.frame!;
    for (let offset = 0; offset < 24000;) {
      if (withTilt && offset === at) for (const change of take.changes) player.command(change);
      const n = Math.min(block, (offset < at ? at : 24000) - offset);
      player.render(audio, offset, n);
      offset += n;
    }
    player.stop();
    return Buffer.from(audio.buffer);
  }
  const moving = replay(512, true);
  expect(moving.equals(replay(127, true))).toBe(true);
  const level = replay(512, false);
  expect(level.equals(moving)).toBe(false);
  expect(level.subarray(0, sample.frame * 8).equals(moving.subarray(0, sample.frame * 8))).toBe(true);
});
