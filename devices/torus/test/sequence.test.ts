import { beforeAll, expect, it } from 'vitest';
import { torusBody, torusScene, type TorusCommand, type TorusSnapshot } from '../src/performance.ts';
import { TorusPlayer } from '../src/player.ts';
import { CavityWorld } from '../src/instrument/cavity.ts';
import { changesBetween } from '../src/record.ts';

beforeAll(async () => { await CavityWorld.prepare(); });

const scene = { ...torusScene(), locked: true, vy: 0.9, vp: -0.5, chord: 2, midGain: 3 };
const shot: TorusSnapshot = { action: 'snapshot', scene, bodies: [
  { ...torusBody(), vx: 1.5 }, { ...torusBody(1, 'triangle'), pinned: true }, { ...torusBody(2, 'box'), vy: 0.9 },
] };
const start: TorusCommand = { action: 'begin', mode: 'reset', scene };
const run = (p: TorusPlayer, size: number, n = 48000) => {
  const out = new Float32Array(2 * n);
  for (let i = 0; i < n; i += size) p.render(out, i, Math.min(size, n - i));
  return out;
};

it('repeats moving shapes and stereo PCM exactly across unrelated block sizes', () => {
  const p = new TorusPlayer(48000);
  const loop = (block: number) => {
    p.command(start);
    p.command(shot);
    const out = run(p, block);
    return { out, snapshot: p.snapshot() };
  };
  const a = loop(512);
  const b = loop(127);
  expect(a.snapshot).toEqual(b.snapshot);
  expect(a.snapshot.bodies[0]!.u).not.toEqual(shot.bodies[0]!.u);
  expect(a.snapshot.bodies[1]!.u).toEqual(shot.bodies[1]!.u);
  expect(a.out.every(Number.isFinite)).toBe(true);
  expect(a.out.some(v => Math.abs(v) > 0.005)).toBe(true);
  expect(Buffer.from(a.out.buffer).equals(Buffer.from(b.out.buffer))).toBe(true);
  expect(shot.bodies[0]!.u).toBe(-Math.PI / 2);
  p.stop();
});

it('free mode carries the world into the next loop, stop releases it', () => {
  const p = new TorusPlayer(48000);
  const free = { ...start, mode: 'free' } as const;
  p.command(free);
  p.command(shot);
  run(p, 512);
  const a = p.snapshot();
  p.command(free);
  expect(p.snapshot()).toEqual(a);
  p.command({ action: 'spawn', body: shot.bodies[0]! });
  expect(p.snapshot().bodies[0]!.vx).toBeCloseTo(a.bodies[0]!.vx + 1.5, 5);
  p.command({ action: 'stop' });
  expect(p.active).toBe(false);
});

it('keeps stable targets when shapes leave and supports recovery from a snapshot', () => {
  const p = new TorusPlayer(48000);
  p.command(start);
  p.command(shot);
  const [a, b, c] = shot.bodies;
  p.command({ action: 'remove', body: a! });
  p.command({ action: 'edit', body: { ...c!, instrument: 'bell', volume: 0.48 } });
  p.command({ action: 'drop', body: b! });
  p.command({ action: 'mute', body: b! });
  expect(p.bodies.map(v => [v.slot, v.on, v.pinned, v.instrument])).toEqual([[1, false, false, 'mallet'], [2, true, false, 'bell']]);
  p.command({ action: 'unmute', body: b! });
  p.command({ action: 'pin', body: { ...b!, u: 1.2 } });
  run(p, 128, 7000);
  expect(p.bodies[0]).toMatchObject({ on: true, pinned: true, u: 1.2 });
  p.command(shot);
  expect(p.bodies).toEqual(shot.bodies);
  p.stop();
});

it('reserves future targets for overdubs and holds a resized pin in place', () => {
  const p = new TorusPlayer(48000);
  p.command({ ...start, action: 'begin', reserved: [0, 1, 2] });
  p.command(shot);
  expect(p.nextSlot([0])).toBe(3);
  p.command({ action: 'edit', body: { ...shot.bodies[1]!, scale: 1.4 } });
  run(p, 128, 2000);
  const at = p.snapshot().bodies[1]!.position;
  run(p, 512, 8000);
  expect(p.snapshot().bodies[1]!.position).toEqual(at);
  p.stop();
});

it('captures user edits and ignores natural motion between frames', () => {
  const after = structuredClone(shot);
  after.bodies[0]!.u += 1;
  after.scene.pitch += 0.1;
  expect(changesBetween(shot, after, false)).toEqual([]);
  after.bodies[0]!.volume = 0.4;
  after.bodies[1]!.pinned = false;
  after.bodies.pop();
  after.bodies.push(torusBody(4));
  expect(changesBetween(shot, after, true).map(e => e.action)).toEqual(['scene', 'remove', 'edit', 'drop', 'spawn']);
});
