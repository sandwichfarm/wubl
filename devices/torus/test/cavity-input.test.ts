import { beforeAll, expect, it, onTestFinished } from 'vitest';
import { CavityWorld, heardAt } from '../src/instrument/cavity.ts';
import { cavityAnchor, MAJOR_R, MINOR_R, tubeDistance } from '../src/instrument/motion.ts';
import { shapeReach } from '../src/instrument/types.ts';
import { torusBody } from '../src/performance.ts';

beforeAll(async () => { await CavityWorld.prepare(); });

const pose = { yaw: 0, pitch: 0 };
const level = { x: 0, y: 0, z: 0 };

it.each([2, -2])('recovers a restored body outside the glass while retaining its glide, vy = %i', vy => {
  const world = CavityWorld.createReady();
  onTestFinished(() => world.dispose());
  const body = { ...torusBody(), position: { x: MAJOR_R, y: 2, z: 0 } };
  world.setPose(pose, level);
  world.sync([body], [body.position]);
  world.setVelocity(0, { x: 0, y: vy, z: 1 });
  world.step(1 / 120, [body], null);
  const reach = shapeReach(body.shape, body.scale);
  expect(tubeDistance(world.locals()[0]!)).toBeCloseTo(MINOR_R - reach - 0.04, 5);
  const speed = world.velocity(0);
  expect(speed.y).toBeLessThan(0);
  expect(speed.y).toBeGreaterThan(-2);
  expect(speed.z).toBeGreaterThan(0.8);
});

it('keeps the held shape on its note while a nudge pushes the free one', () => {
  const world = CavityWorld.createReady();
  onTestFinished(() => world.dispose());
  const bodies = [torusBody(), torusBody(1)];
  world.setPose(pose, level);
  world.sync(bodies, bodies.map(b => cavityAnchor(b.u, b.v, 0.18)));
  const at = cavityAnchor(0.8, 1.65, 0.18);
  world.hold(0, at);
  world.step(1 / 120, bodies, 0);
  world.nudge({ screenX: 0.15, screenY: 0 });
  world.step(1 / 120, bodies, 0);
  const note = heardAt(world.locals()[0]!);
  expect(note.u).toBeCloseTo(0.8, 5);
  expect(note.v).toBeCloseTo(1.65, 5);
  expect(world.velocity(0)).toEqual(level);
  expect(world.velocity(1).x).toBeGreaterThan(0);
  world.release();
  world.setPose(pose, { ...level, y: -9.2 });
  world.gravity().y = 0;
  expect(world.gravity().y).toBe(-9.2);
  world.step(1 / 120, bodies, null);
  expect(world.velocity(0).y).toBeLessThan(0);
});
