import { afterEach, expect, it, vi } from 'vitest';
import { FRAMES, WasmChain } from '../../../experiments/dsp-wasm/host/chain.ts';
import { SynchronousDsp } from '../../../experiments/dsp-wasm/host/pull.ts';
import type { DeviceEvent } from '../../../packages/protocol/src/index.ts';
import { fxPatch, modules, polyPatch, rate, stage, start } from './dsp-fixtures.ts';

const stages = [stage('poly', { ...polyPatch, noise: 35 }), stage('fx-saturate', fxPatch)];
const notes=(t:number):DeviceEvent[]=>[{kind:'on',t,note:60,vel:.8},{kind:'on',t:t+7,note:67,vel:.6}];
const next=(t:number):DeviceEvent[]=>[{kind:'off',t:t+111,note:60}];

function setup(tracks:number[]) {
  const blocks:{track:number;t0:number;pcm:Float32Array}[]=[];
  const replies:{t:string;track:number;t0?:number}[]=[];
  const dsp=new SynchronousDsp(rate,event=>replies.push({...event}), (track,_token,t0,pcm)=>blocks.push({track,t0,pcm:pcm.slice()}));
  for(const track of tracks) {
    dsp.command({t:'dspOpen',track,token:track+1,stages,modules},0);
    dsp.command({t:'dspBlock',track,token:track+1,t0:start,events:[notes(start),[]]},0);
    dsp.command({t:'dspBlock',track,token:track+1,t0:start+FRAMES,events:[next(start+FRAMES),[]]},0);
  }
  return {dsp,blocks,replies};
}
function block(blocks:ReturnType<typeof setup>['blocks'],track:number,t0:number) {
  const hit=blocks.findLast(b=>b.track===track && b.t0===t0);
  if(!hit) throw Error('Expected mixer block');
  return hit.pcm;
}
afterEach(()=>vi.restoreAllMocks());

it('spreads whole-chain work across quanta but publishes only at block boundaries',()=>{
  const render=vi.spyOn(WasmChain.prototype,'render');
  const {dsp,blocks,replies}=setup([0,1,2,3]);
  dsp.process(start);expect(render).toHaveBeenCalledTimes(4);
  dsp.process(start+128);expect(render).toHaveBeenCalledTimes(5);
  dsp.process(start+256);expect(render).toHaveBeenCalledTimes(6);
  dsp.process(start+384);expect(render).toHaveBeenCalledTimes(7);
  expect(blocks.filter(b=>b.t0===start+FRAMES)).toHaveLength(0);
  expect(replies.filter(r=>r.t==='dspDone' && r.t0===start+FRAMES)).toHaveLength(0);
  dsp.process(start+FRAMES);expect(render).toHaveBeenCalledTimes(8);
  const reference=new WasmChain(stages,modules,rate);
  const first=reference.render(start,[notes(start),[]]).slice();
  const second=reference.render(start+FRAMES,[next(start+FRAMES),[]]).slice();
  for(const track of [0,1,2,3]) {
    expect(block(blocks,track,start)).toEqual(first);
    expect(block(blocks,track,start+FRAMES)).toEqual(second);
  }
  expect(replies.filter(r=>r.t==='dspDone' && r.t0===start+FRAMES)).toHaveLength(4);
});

it('invalidates forecast on live input and preserves a one-sample cross-boundary tap',()=>{
  const {dsp,blocks,replies}=setup([3]);
  dsp.process(start);dsp.process(start+128);
  expect(blocks.filter(b=>b.t0===start+FRAMES)).toHaveLength(0);
  const t=start+FRAMES-1;
  dsp.command({t:'dspLive',track:3,token:4,event:{kind:'on',note:72,vel:.7}},t);
  dsp.command({t:'dspLive',track:3,token:4,event:{kind:'off',note:72}},t);
  dsp.process(t);dsp.process(start+FRAMES);
  const reference=new WasmChain(stages,modules,rate);
  const first=reference.render(start,[notes(start),[]],undefined,[{kind:'on',note:72,vel:.7,t},{kind:'off',note:72,t:t+1}]).slice();
  const second=reference.render(start+FRAMES,[next(start+FRAMES),[]],undefined,[{kind:'off',note:72,t:t+1}]).slice();
  expect(block(blocks,3,start)).toEqual(first);
  expect(block(blocks,3,start+FRAMES)).toEqual(second);
  expect(replies.filter(r=>r.t==='dspDone' && r.t0===start+FRAMES)).toHaveLength(1);
});

it('never forecasts across gaps or after revocation, even with irregular callback frames',()=>{
  const render=vi.spyOn(WasmChain.prototype,'render');
  const blocks:number[]=[], replies:{t:string;t0?:number}[]=[];
  const dsp=new SynchronousDsp(rate,event=>replies.push({...event}),(_track,_token,t0)=>blocks.push(t0));
  dsp.command({t:'dspOpen',track:3,token:4,stages,modules},0);
  dsp.command({t:'dspBlock',track:3,token:4,t0:start,events:[notes(start),[]]},0);
  dsp.command({t:'dspBlock',track:3,token:4,t0:start+2*FRAMES,events:[[],[]]},0);
  dsp.process(start);dsp.process(start+100);dsp.process(start+400);
  expect(render).toHaveBeenCalledTimes(1);
  dsp.command({t:'dspClose',track:3,token:4},start+400);
  dsp.process(start+2*FRAMES);
  expect(blocks).toEqual([start]);
  expect(replies.filter(r=>r.t==='dspDone')).toHaveLength(1);
});

it('accepts a late plan for a live-only current block and advances once',()=>{
  const blocks:{track:number;t0:number;pcm:Float32Array}[]=[];
  const replies:{t:string;t0?:number}[]=[];
  const dsp=new SynchronousDsp(rate,event=>replies.push({...event}), (track,_token,t0,pcm)=>blocks.push({track,t0,pcm:pcm.slice()}));
  dsp.command({t:'dspOpen',track:3,token:4,stages,modules},0);
  const live={kind:'on' as const,note:72,vel:.7};
  dsp.command({t:'dspLive',track:3,token:4,event:live},start+1);
  dsp.process(start+1);
  dsp.command({t:'dspBlock',track:3,token:4,t0:start,events:[notes(start),[]]},start+2);
  dsp.command({t:'dspBlock',track:3,token:4,t0:start+FRAMES,events:[next(start+FRAMES),[]]},start+2);
  dsp.process(start+2);dsp.process(start+128);dsp.process(start+FRAMES);
  const reference=new WasmChain(stages,modules,rate);
  const first=reference.render(start,[notes(start),[]],undefined,[{...live,t:start+1}]).slice();
  const second=reference.render(start+FRAMES,[next(start+FRAMES),[]]).slice();
  expect(block(blocks,3,start)).toEqual(first);
  expect(block(blocks,3,start+FRAMES)).toEqual(second);
  expect(replies.filter(r=>r.t==='dspDone' && r.t0===start)).toHaveLength(1);
  expect(replies.filter(r=>r.t==='dspDone' && r.t0===start+FRAMES)).toHaveLength(1);
});

it('discards a cached future block on planned cutover and on flush',()=>{
  const cut=setup([3]);
  cut.dsp.process(start);cut.dsp.process(start+128);
  cut.dsp.command({t:'dspClose',track:3,token:4,until:start+FRAMES},start+128);
  cut.dsp.process(start+FRAMES);
  expect(cut.blocks.filter(b=>b.t0===start+FRAMES)).toHaveLength(0);
  expect(cut.replies.filter(r=>r.t==='dspDone' && r.t0===start+FRAMES)).toHaveLength(0);
  const flush=setup([3]);
  flush.dsp.process(start);flush.dsp.process(start+128);flush.dsp.clear();flush.dsp.process(start+FRAMES);
  expect(flush.blocks.filter(b=>b.t0===start+FRAMES)).toHaveLength(0);
  expect(flush.replies.filter(r=>r.t==='dspDone' && r.t0===start+FRAMES)).toHaveLength(0);
});

it('preserves the current mixer slot when a future block traps', () => {
  const { dsp, blocks, replies } = setup([3]);
  dsp.process(start);
  vi.spyOn(WasmChain.prototype, 'render').mockImplementationOnce(() => { throw Error('future trap'); });
  dsp.process(start + 128);
  dsp.process(start + 384);
  expect(replies.map(event => event.t)).toEqual(['dspReady', 'dspDone']);
  expect(blocks.map(b => b.t0)).toEqual([start]);
  dsp.process(start + FRAMES);
  expect(replies.at(-1)).toMatchObject({ t: 'dspFault', track: 3, token: 4 });
  expect(blocks.map(b => b.t0)).toEqual([start]);
});


it('precomputes the first block without publishing early and invalidates it for a late predecessor', () => {
  const render = vi.spyOn(WasmChain.prototype, 'render');
  const { dsp, blocks, replies } = setup([3]);
  dsp.process(start - 384);
  expect(render).toHaveBeenCalledTimes(1);
  expect(blocks).toHaveLength(0);
  expect(replies.filter(r => r.t === 'dspDone')).toHaveLength(0);
  const prior = start - FRAMES;
  dsp.command({ t:'dspBlock', track:3, token:4, t0:prior, events:[[],[]] }, start - 300);
  dsp.process(start - 300);
  dsp.process(start);
  const reference = new WasmChain(stages, modules, rate);
  reference.render(prior, [[],[]]);
  const expected = reference.render(start, [notes(start),[]]).slice();
  expect(block(blocks, 3, start)).toEqual(expected);
  expect(replies.filter(r => r.t === 'dspDone' && r.t0 === start)).toHaveLength(1);
});

it('restores a speculative first block when live input arrives', () => {
  const { dsp, blocks } = setup([3]);
  dsp.process(start - 384);
  const t = start - 300;
  dsp.command({ t:'dspLive', track:3, token:4, event:{ kind:'on', note:72, vel:0.7 } }, t);
  dsp.process(t);
  dsp.process(start);
  const reference = new WasmChain(stages, modules, rate);
  reference.render(start - FRAMES, [[],[]], undefined, [{ kind:'on', note:72, vel:0.7, t }]);
  const expected = reference.render(start, [notes(start),[]]).slice();
  expect(block(blocks, 3, start)).toEqual(expected);
});

it('does not also forecast a block in a quantum that handled a live replay', () => {
  const render = vi.spyOn(WasmChain.prototype, 'render');
  const { dsp, blocks } = setup([3]);
  dsp.process(start);
  dsp.command({ t:'dspLive',track:3,token:4,event:{kind:'on',note:75,vel:.7} }, start+128);
  dsp.process(start+128);
  expect(render).toHaveBeenCalledTimes(2);
  expect(blocks.map(b=>b.t0)).toEqual([start,start]);
  dsp.process(start+256);
  expect(render).toHaveBeenCalledTimes(3);
  dsp.process(start+FRAMES);
  expect(render).toHaveBeenCalledTimes(3);
  const reference=new WasmChain(stages,modules,rate);
  reference.render(start,[notes(start),[]],undefined,[{kind:'on',note:75,vel:.7,t:start+128}]);
  expect(block(blocks,3,start+FRAMES)).toEqual(reference.render(start+FRAMES,[next(start+FRAMES),[]]));
});

it('keeps each committed DSP range across several edits in one horizon', () => {
  const ledger: number[] = [];
  const ready: number[] = [];
  const plans: number[] = [];
  const dsp = new SynchronousDsp(rate,event=>{
    if(event.t==='dspDone') ledger.push(event.token);
    if(event.t==='dspReady') ready.push(event.token);
  },()=>{},(_track,token)=>plans.push(token));
  for (let token=1;token<=4;token++) {
    const t0=start+(token-1)*FRAMES;
    dsp.command({t:'dspOpen',track:1,token,stages,modules},0);
    dsp.command({t:'dspBlock',track:1,token,t0,events:[notes(t0),[]]},0);
    if (token!==4) dsp.command({t:'dspClose',track:1,token,until:t0+FRAMES},0);
  }
  // An old, in-flight close may revoke just one of the draining ranges.
  dsp.command({t:'dspClose',track:1,token:2},0);
  dsp.command({t:'dspOpen',track:1,token:3,stages,modules},0);
  dsp.command({t:'dspBlock',track:1,token:3,t0:start,events:[[],[]]},0);
  for (let t=start;t<start+4*FRAMES;t+=128) dsp.process(t);
  expect(ready).toEqual([1,2,3,4]);
  expect(plans).toEqual([1,2,3,4]);
  expect(ledger).toEqual([1,3,4]);
});
