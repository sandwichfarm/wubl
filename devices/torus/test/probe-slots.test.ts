import assert from "node:assert/strict";
import { it } from "vitest";
import { topSpawnUv } from "../src/instrument/motion.ts";
import { ProbeSlots } from "../src/instrument/probe-slots.ts";

const sphere = { shape: "sphere", instrument: "glass", scale: 1, on: true, volume: 0.8 } as const;
const pose = { yaw: 0.2, pitch: 1.2, roll: -0.5 };

it("rebuilds missing bodies in spawn order without dislodging a pin or retuning its chord", () => {
  const slots = new ProbeSlots();
  slots.appendFree({ u: 1, v: 2 });
  const moving = slots.bodies[0]!;
  moving.vu = 0.5;
  const pin = { x: 1, y: 0, z: 2 };
  const chord = [60, 64, 67];
  slots.parked.push(pin);
  slots.stuckNotes.push(chord);

  slots.reconcile([sphere, sphere, sphere], pose);
  assert.equal(slots.bodies[0], moving);
  assert.deepEqual(slots.bodies, [
    { u: 1, v: 2, vu: 0.5, vv: 0 },
    { ...topSpawnUv(pose, 1), vu: 0, vv: 0 },
    { ...topSpawnUv(pose, 2), vu: 0, vv: 0 },
  ]);
  assert.deepEqual(slots.parked, [null, pin, null]);
  assert.deepEqual(slots.stuckNotes, [[], chord, []]);
  assert.notEqual(slots.stuckNotes[0], slots.stuckNotes[2]);
});

it("drops retired slots and gives a replacement shape its own silent, unpinned state", () => {
  const slots = new ProbeSlots();
  slots.reconcile([sphere, sphere], pose);
  slots.parked[1] = { x: 1, y: 0, z: 2 };
  slots.stuckNotes[1] = [60];
  slots.reconcile([sphere], pose);
  slots.appendFree({ u: 2, v: 3 });
  assert.equal(slots.bodies.length, 2);
  assert.deepEqual(slots.bodies[1], { u: 2, v: 3, vu: 0, vv: 0 });
  assert.deepEqual(slots.parked, [null, null]);
  assert.deepEqual(slots.stuckNotes, [[], []]);
});
