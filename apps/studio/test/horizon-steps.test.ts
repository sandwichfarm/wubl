import { expect, it } from 'vitest';
import { Studio } from '../src/audio/studio.ts';

function controller(native = false) {
  const subject: {
    observeStarvation(now:number, starved:number[]):void;
    horizonMs:number; xruns:number; audibleFrame:number; lock:number|null;
  } = Object.assign(Object.create(Studio.prototype), {
    horizonMs:40, xruns:0, lastStarved:[], starveLog:[], audio:{native}, lock:null, audibleFrame:512,
  });
  return subject;
}

it('paces catch-up on the audio clock while counting even coalesced misses', () => {
  const s = controller();
  s.observeStarvation(150, [2,3]);
  expect(s.horizonMs).toBe(50);
  s.observeStarvation(300, [10,4]);
  expect(s.horizonMs).toBe(50);
  expect(s.xruns).toBe(14);
  for (let i=1;i<=12;i++) {
    s.audibleFrame = (i+1)*512;
    s.observeStarvation(300+i, [10+i,4]);
  }
  expect(s.horizonMs).toBe(60);
  expect(s.xruns).toBe(26);
  s.observeStarvation(10311, [22,4]);
  expect(s.horizonMs).toBe(60);
  s.observeStarvation(10313, [22,4]);
  expect(s.horizonMs).toBe(50);
  s.observeStarvation(12314, [22,4]);
  expect(s.horizonMs).toBe(40);
});

it('does not compete with native adaptation or override a horizon lock', () => {
  for (const native of [true,false]) {
    const s = controller(native);
    if (!native) s.lock = 20;
    s.observeStarvation(200, [8,12]);
    expect(s.xruns).toBe(20);
    expect(s.horizonMs).toBe(40);
    s.horizonMs = 70;
    s.observeStarvation(12000, [8,12]);
    expect(s.horizonMs).toBe(70);
  }
});

it('leaves voluntary low horizons alone when there is no starvation to recover from', () => {
  const s = controller();
  s.horizonMs = 20;
  s.observeStarvation(15000, [0]);
  expect(s.horizonMs).toBe(20);
});
