import { describe, expect, it } from 'vitest';
import { browserOutput, newUnderrun } from '../src/audio/output-counters.ts';
import { LoadGovernor } from '../src/audio/load.ts';

const read = (underrunEvents: number, underrunDuration: number, totalDuration: number) =>
  browserOutput({playbackStats:{underrunEvents, underrunDuration, totalDuration}});

describe('device-level playback pressure', () => {
  it('distinguishes unavailable counters, a healthy context and a cumulative underrun', () => {
    expect(browserOutput(null)).toBeUndefined();
    expect(browserOutput({})).toBeUndefined();
    expect(browserOutput({get playbackStats(): never { throw Error('unavailable'); }})).toBeUndefined();
    expect(read(0,0,0)).toBeUndefined();
    expect(read(1,NaN,1)).toBeUndefined();
    expect(read(.5,.01,1)).toBeUndefined();
    expect(read(-1,0,1)).toBeUndefined();
    expect(read(0,0,1)).toEqual({underruns:0,underrunMs:0,durationMs:1000});
    expect(read(2,.012,3)).toEqual({underruns:2,underrunMs:12,durationMs:3000});
    expect(newUnderrun(read(0,0,3),read(1,.01,1))).toBe(false);
  });

  it('throttles UI once per new event without adding track XRUNs or moving the lock', () => {
    const governor = new LoadGovernor(48000,512,8);
    const observe = (now:number, count:number) => governor.update(now, {
      horizon:40, locked:true, xruns:0, buffer:0, browserOutput:read(count,count*.01,now/1000),
    },[]);
    observe(1000,3);
    expect(governor.report.fps).toBe(60);
    expect(observe(1300,4)).toBeNull();
    expect(governor.report.fps).toBe(15);
    expect(governor.report.xruns).toBe(0);
    observe(3500,4);
    observe(5700,4);
    expect(governor.report.fps).toBe(60);
    governor.reset();
    expect(governor.report.browserOutput).toBeUndefined();
  });
});
