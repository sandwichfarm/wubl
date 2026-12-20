import { describe, expect, it, vi } from 'vitest';
import { dry } from '../src/agent/args.ts';
import { HEALTH_TOOLS } from '../src/agent/tools-health.ts';

const tool = HEALTH_TOOLS.find(t => t.name === 'playback_performance')!;
function fixture() {
  const report = { active: true, load: .6, headroom: .4, renderer: .2, fps: 30, replyP99: 8, marginP5: 9, callbackMs: 2, xruns: 0, horizonMs: 40, locked: false, adaptiveQuality: false, reduced: 0, calibration: 'ready', tracks: [{track: 0, ms: 8}, {track: 1, ms: 4}] };
  const studio = { performanceReport: report, projectedLoad: vi.fn(() => .7), projectedLoadBasis: vi.fn(() => 'poly-reference'), setAdaptiveQuality: vi.fn(), recalibrate: vi.fn() };
  const store = { studio, project: { tracks: [{name:'A'}, {name:'B'}] }, freezeBlocker: (i: number) => i === 0 ? 'already frozen' : null, freeze: vi.fn(async () => ({ ok: true, frames: 100, rendered_tracks: [2] })) };
  return {store, studio};
}

describe('playback performance agent tool', () => {
  it('reports one-based tracks and projects a requested module', async () => {
    const {store,studio} = fixture();
    const result = await tool.run(store as never, {}) as { tracks: {track:number;name:string;freeze_blocker:string | null}[] };
    expect(result.tracks[0]).toMatchObject({track:1,name:'A',freeze_blocker:'already frozen'});
    expect(await tool.run(store as never, {action:'project',kind:'poly'})).toMatchObject({projected_load:.7,projection_basis:'poly-reference',kind:'poly'});
    expect(studio.projectedLoad).toHaveBeenCalledWith('poly');
    expect(studio.projectedLoadBasis).toHaveBeenCalledWith('poly');
  });
  it('estimates one whole chain and rejects ambiguous or missing destinations', async () => {
    const {store,studio} = fixture();
    const project = { tracks: [{ instrument:{kind:'poly'}, effects:[{kind:'fx-drive'},{kind:'fx-delay',bypass:true}] }] };
    const source = { ...store, project };
    const args = { action:'project', track:1 };
    const result = await tool.run(source as never, args) as {projected_load:number};
    expect(result).toMatchObject({available:true,track:1,modules:2,projection_basis:'poly-reference'});
    expect(result.projected_load).toBeCloseTo(.8);
    expect(studio.projectedLoad.mock.calls).toEqual([['poly'],['fx-drive']]);
    await expect(tool.run(source as never, {...args,kind:'poly'})).rejects.toThrow('either');
    await expect(tool.run(source as never, {...args,track:2})).rejects.toThrow('track');
  });
  it('withholds stale or pending load estimates', async () => {
    const {store,studio} = fixture();
    studio.performanceReport.active = false;
    expect(await tool.run(store as never, {action:'project'})).toMatchObject({projected_load:null,projection_basis:null});
    studio.performanceReport.active = true;
    studio.performanceReport.calibration = 'pending';
    expect(await tool.run(store as never, {})).toMatchObject({projected_poly_load:null});
    expect(studio.projectedLoad).not.toHaveBeenCalled();
  });
  it('requires explicit quality selection and does not change it during dry runs', async () => {
    const {store,studio} = fixture();
    await expect(tool.run(store as never, {action:'quality'})).rejects.toThrow('enabled must be true or false');
    await dry.run(async () => tool.run(store as never, {action:'quality',enabled:true}));
    expect(studio.setAdaptiveQuality).not.toHaveBeenCalled();
    await tool.run(store as never, {action:'quality',enabled:false});
    expect(studio.setAdaptiveQuality).toHaveBeenCalledWith(false);
  });
  it('freezes the highest-cost eligible track, but only checks in a dry run', async () => {
    const {store} = fixture();
    expect(await dry.run(async () => tool.run(store as never, {action:'freeze'}))).toMatchObject({track:2,checked_only:true});
    expect(store.freeze).not.toHaveBeenCalled();
    expect(await tool.run(store as never, {action:'freeze'})).toMatchObject({track:2,frames:100});
    expect(store.freeze).toHaveBeenCalledWith(1);
  });
});
