import { expect, it } from 'vitest';
import { HorizonPolicy, type HorizonSample } from '../src/audio/horizon.ts';

const sample: HorizonSample = { now:0, horizon:40, locked:false, playing:true, missed:false, near:false,
  load:.25, age:2, marginP5:35, replyP99:3, samples:128 };

function exercise() {
  let now = 0;
  const policy = new HorizonPolicy();
  return (overrides: Partial<HorizonSample> = {}, count = 1) => {
    const changes: number[] = [];
    for (let i=0; i<count; i++, now+=250) {
      const ms = policy.update({...sample,now,...overrides},512 / 48);
      if (ms !== null) changes.push(ms);
    }
    return changes;
  };
}

it('only shortens a measured, stable and playing horizon one step at a time', () => {
  const ticks = exercise();
  expect(ticks({},20)).toEqual([]);
  expect(ticks()).toEqual([30]);
  expect(ticks({horizon:30},21)).toEqual([20]);
  expect(ticks({horizon:20},40)).toEqual([]);
  expect(ticks({horizon:20,load:.85},2)).toEqual([30]);
  expect(ticks({horizon:30},100)).toEqual([]);
});

it('cancels the full stability window after uncertainty, pressure, or a manual lock', () => {
  for (const change of [{locked:true},{playing:false},{samples:70},{marginP5:21},{load:.6},{replyP99:12},{age:13},{missed:true}]) {
    const ticks = exercise();
    expect(ticks({},20)).toEqual([]);
    expect(ticks(change)).toEqual([]);
    expect(ticks({},20)).toEqual([]);
  }
});

it('rejects stale partial history when the clock stalls or the horizon changes', () => {
  const policy = new HorizonPolicy();
  for (let now=0; now<5000; now+=250) expect(policy.update({...sample,now},512/48)).toBeNull();
  expect(policy.update({...sample,now:6000},512/48)).toBeNull();
  expect(policy.update({...sample,now:11000,horizon:30},512/48)).toBeNull();
});

it('keeps the pressure cooldown measurable across capture changes, stalls and resets', () => {
  const policy = new HorizonPolicy();
  const advise = (now: number, overrides: Partial<HorizonSample> = {}) =>
    policy.update({ ...sample, now, near:true, ...overrides }, 512 / 48);
  for (const now of [0, 250, 500]) expect(advise(now, { liveSidechain:true })).toBeNull();
  expect(policy.retryAfter).toBe(-Infinity);
  expect(advise(750)).toBeNull();
  expect(advise(999)).toBeNull();
  expect(advise(1000)).toBe(50);
  expect(policy.retryAfter).toBe(31000);
  policy.reset();
  expect(advise(1250, { missed:true })).toBeNull();
  expect(policy.retryAfter).toBe(31250);
  expect(advise(1500, { age:81 })).toBeNull();
  expect(advise(1750)).toBeNull();
  expect(advise(2499)).toBeNull();
  expect(advise(2500)).toBe(50);
  expect(advise(2750, { horizon:150 })).toBeNull();
  expect(advise(3000, { horizon:150 })).toBeNull();
});
