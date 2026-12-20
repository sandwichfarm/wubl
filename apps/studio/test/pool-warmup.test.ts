import { expect, it, vi } from 'vitest';
import { NO_LATENCY } from '@wubl/engine';
import type { DeviceEvent } from '@wubl/protocol';
import { Studio } from '../src/audio/studio.ts';
import { Projection } from '../src/audio/wasm/renderer.ts';

function projected(id: string, slot: number) {
  return {
    info: { instanceId:id, track:0, slot, status:'streaming', hello:null },
    projection: new Projection(id, slot === 0 ? 'poly' : 'fx-saturate', {}),
    handle: { send:vi.fn() }, encoding:'f32', ready:true, outstanding:0,
  };
}

it('hands a warming whole chain to one pool route on the first ready block', () => {
  const synth = projected('synth', 0), insert = projected('fx', 1);
  const track = { instrument:{id:'synth'}, effects:[{id:'fx'}] };
  const render = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  interface Harness {
    dispatch(plan: {t0:number; frames:number; bpm:number; playing:boolean; notes:never[][]; params:Map<string, DeviceEvent[]>}):void;
    onBlock(session: typeof synth, block: {t0:number; frames:number; pcm: Float32Array; ms:number}): void;
  }
  const studio: Harness = Object.assign(Object.create(Studio.prototype), {
    scheduler:{project:{tracks:[track]}}, plan:{direct:[true],busy:false}, busChains:[], latency:NO_LATENCY,
    devices:new Map([['synth',synth],['fx',insert]]), jobs:new Map(), mixAuto:new Map(),
    dsp:{mode:'pool',render}, levelTaps:new Set(), inputTracks:new Set(), directOwners:new Map(),
  });
  insert.projection.params.drive = 1;
  const automation = (t: number, value: number) => new Map<string, DeviceEvent[]>([
    ['fx',[{kind:'param',id:'drive',t,value}]],
  ]);
  const plan = {t0:0,frames:512,bpm:120,playing:false,notes:[[]],params:automation(0, 3)};
  studio.dispatch(plan);
  expect(synth.handle.send).toHaveBeenCalledOnce();
  expect(render).toHaveBeenCalledOnce();
  // A later block can switch routes even if the earlier iframe insert has not replied.
  expect(insert.projection.params.drive).toBe(3);
  studio.dispatch({...plan,t0:512,params:automation(512, 7)});
  expect(synth.handle.send).toHaveBeenCalledOnce();
  expect(render).toHaveBeenCalledTimes(2);
  expect(synth.projection.projected && insert.projection.projected).toBe(true);
  studio.onBlock(synth, {t0:0, frames:512, pcm:new Float32Array(1024), ms:0.1});
  expect(insert.handle.send).toHaveBeenLastCalledWith(expect.objectContaining({
    type:'render', t0:0, events:automation(0,3).get('fx'),
  }));
  expect(render).toHaveBeenCalledTimes(2);
  expect(insert.projection.projected).toBe(true);
  expect(insert.projection.params.drive).toBe(7);
});
