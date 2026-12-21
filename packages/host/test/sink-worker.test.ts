import { afterEach, expect, it, vi } from 'vitest';
import { SinkWorkerCore } from '../src/sink-worker-core.ts';
import type { WorkerHostMessage } from '../src/worker-protocol.ts';

const ports: MessagePort[] = [];
afterEach(() => { for (const p of ports.splice(0)) p.close(); });
function fixture() {
  const messages: WorkerHostMessage[] = [];
  const core = new SinkWorkerCore(m => messages.push(m));
  const peer = () => { const mc = new MessageChannel(); ports.push(mc.port1, mc.port2); return mc; };
  const a = peer(), b = peer();
  core.attach(0,a.port1); core.attach(1,b.port1);
  return {core,messages,a:a.port2,b:b.port2,sinkA:a.port1,sinkB:b.port1,peer};
}
const wait = (ms = 10) => new Promise(r => setTimeout(r, ms));
const block = {track:0,t0:512,frames:2,bpm:120,playing:true,direct:false};
const stages = [{sink:0,channel:'a',events:[]},{sink:1,channel:'b',events:[]}];

function receiveBlock(sink: MessagePort, channelId: string, pcm: Float32Array, t0 = block.t0) {
  sink.onmessage?.(new MessageEvent('message', {
    data:{type:'inc.channel.event',channelId,payload:{type:'block',t0,frames:block.frames,pcm}},
  }));
}

it('runs authorized sink channels in order and returns complete PCM', async () => {
  const {core,messages,a,b} = fixture();
  const seen: unknown[] = [];
  a.onmessage = ({data}) => { seen.push(data); a.postMessage({type:'inc.channel.event',channelId:'a',payload:{type:'block',t0:512,frames:2,pcm:new Float32Array([1,2,3,4]),ms:1}}); };
  b.onmessage = ({data}) => { seen.push(data); b.postMessage({type:'inc.channel.event',channelId:'b',payload:{type:'block',t0:512,frames:2,pcm:new Float32Array([2,4,6,8]),ms:2}}); };
  core.start(1,stages,block); await vi.waitFor(() => expect(messages.some(m => m.t === 'done')).toBe(true));
  expect(seen).toHaveLength(2);
  expect(seen[1].payload.input).toEqual(new Float32Array([1,2,3,4]));
  expect(messages).toEqual([{t:'done',id:1,ms:[1,2],pcm:new Float32Array([2,4,6,8])}]);
});

it('retains the dry buffer for a stereo blend and returns the blended stereo PCM', () => {
  const {core,messages,sinkA,sinkB} = fixture();
  const send = vi.spyOn(sinkB, 'postMessage');
  const dry = new Float32Array([2,4,6,8]);
  core.start(1, [stages[0]!, {...stages[1]!,slot:{mix:.25}}], block);
  receiveBlock(sinkA, 'a', dry);
  const [envelope, transfer] = send.mock.calls[0]!;
  expect(envelope).toEqual({type:'inc.channel.emit',channelId:'b',payload:{
    type:'render',t0:512,frames:2,bpm:120,playing:true,events:[],input:dry,
  }});
  expect(transfer).toEqual([]);
  expect(dry.byteLength).toBe(16);
  receiveBlock(sinkB, 'b', new Float32Array([10,12,14,16]));
  expect(messages).toEqual([{t:'done',id:1,ms:[null,null],pcm:new Float32Array([4,6,8,10])}]);
});

it('hands off the original dry buffer after a fully dry insert to an unshaped effect', () => {
  const {core,messages,sinkA,sinkB,peer} = fixture();
  const c = peer();
  core.attach(2, c.port1);
  const send = vi.spyOn(c.port1, 'postMessage');
  const dry = new Float32Array([1,2,3,4]);
  core.start(1, [stages[0]!, {...stages[1]!,slot:{mix:0}}, {sink:2,channel:'c',events:[]}], block);
  receiveBlock(sinkA, 'a', dry);
  receiveBlock(sinkB, 'b', new Float32Array([5,6,7,8]));
  const [envelope, transfer] = send.mock.calls[0]!;
  expect(envelope.payload.input).toBe(dry);
  expect(transfer).toHaveLength(1);
  expect(transfer).toContain(dry.buffer);
  expect(dry.byteLength).toBe(0);
  receiveBlock(c.port1, 'c', new Float32Array([9,10,11,12]));
  expect(messages).toEqual([{t:'done',id:1,ms:[null,null,null],pcm:new Float32Array([9,10,11,12])}]);
});

it('sends owned mid and side inputs in sequence and delivers the recombined block to the mixer', async () => {
  const {core,messages,b,sinkA,sinkB,peer} = fixture();
  const c = peer(), mix = peer();
  core.attach(2, c.port1);
  core.attachMixer(mix.port1);
  const midSend = vi.spyOn(sinkB, 'postMessage'), sideSend = vi.spyOn(c.port1, 'postMessage');
  const mid = vi.fn(), side = vi.fn(), output = vi.fn();
  b.onmessage = ({data}) => {
    mid(data.payload.input);
    receiveBlock(sinkB, 'b', new Float32Array([6,10,5,7]));
  };
  c.port2.onmessage = ({data}) => {
    side(data.payload.input);
    receiveBlock(c.port1, 'c', new Float32Array([0,4,1,3]));
  };
  mix.port2.onmessage = ({data}) => output(data);
  const dry = new Float32Array([6,2,2,4]);
  core.start(1, [stages[0]!, {...stages[1]!,slot:{ms:'mid'}}, {sink:2,channel:'c',events:[],slot:{ms:'side',mix:.5}}],
    {...block,direct:true,token:5});
  receiveBlock(sinkA, 'a', dry);
  await vi.waitFor(() => expect(output).toHaveBeenCalled());
  expect(mid).toHaveBeenCalledWith(new Float32Array([4,4,3,3]));
  expect(side).toHaveBeenCalledWith(new Float32Array([2,2,-1,-1]));
  expect(midSend.mock.calls[0]?.[1]).toHaveLength(1);
  expect(sideSend.mock.calls[0]?.[1]).toHaveLength(1);
  expect(dry).toEqual(new Float32Array([6,2,2,4]));
  expect(output).toHaveBeenCalledWith({t:'blk',track:0,t0:512,token:5,data:new Float32Array([10,6,6.5,5.5])});
  expect(messages).toEqual([{t:'done',id:1,ms:[null,null,null]}]);
});

it('forwards unrelated control traffic and transfers direct output only to the mixer', async () => {
  const {core,messages,a,peer} = fixture();
  const mix = peer(), output = vi.fn(); mix.port2.onmessage = e => output(e.data); core.attachMixer(mix.port1);
  a.onmessage = () => a.postMessage({type:'inc.channel.event',channelId:'a',payload:{type:'block',t0:512,frames:2,pcm:new Float32Array([1,2,3,4]),ms:1}});
  a.postMessage({type:'inc.channel.event',channelId:'a',payload:{type:'param',id:'gain',value:.5}});
  core.start(1,stages.slice(0,1),{...block,direct:true,token:5}); await vi.waitFor(() => { expect(output).toHaveBeenCalled(); expect(messages.some(m => m.t === 'done')).toBe(true); });
  expect(messages).toContainEqual({t:'sink',sink:0,message:{type:'inc.channel.event',channelId:'a',payload:{type:'param',id:'gain',value:.5}}});
  expect(messages).toContainEqual({t:'done',id:1,ms:[1]});
  expect(output).toHaveBeenCalledWith({t:'blk',track:0,t0:512,token:5,data:new Float32Array([1,2,3,4])});
});

it('rejects malformed replies and consumes late cancelled blocks', async () => {
  const {core,messages,a} = fixture();
  a.onmessage = () => a.postMessage({type:'inc.channel.event',channelId:'a',payload:{type:'block',t0:512,frames:2,pcm:new Float32Array([NaN,0,0,0]),ms:1}});
  core.start(1,stages,block); await vi.waitFor(() => expect(messages.some(m => m.t === 'done')).toBe(true));
  expect(messages).toContainEqual({t:'done',id:1,ms:[],error:'invalid block reply',stage:0});
  core.start(2,stages,{...block,t0:1024}); core.cancel();
  a.postMessage({type:'inc.channel.event',channelId:'a',payload:{type:'block',t0:1024,frames:2,pcm:new Float32Array(4),ms:1}});
  await wait();
  expect(messages.filter(m => m.id === 2)).toEqual([{t:'done',id:2,ms:[],error:'cancelled'}]);
  expect(messages.filter(m => m.t === 'sink')).toHaveLength(0);
});

it('attributes a malformed shaped stage and reports only an actually stalled active stage', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const {core,messages,sinkA,sinkB} = fixture();
  try {
    core.start(1,[stages[0]!, {...stages[1]!,slot:{mix:.5}}],{...block,slowAfterMs:1500});
    // The first stage completes; only the second is waiting after this point.
    sinkA.onmessage?.(new MessageEvent('message', { data:{type:'inc.channel.event',channelId:'a',payload:{type:'block',t0:512,frames:2,pcm:new Float32Array(4)}} }));
    vi.advanceTimersByTime(1499);
    expect(messages.filter(m=>m.t==='slow')).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(messages.filter(m=>m.t==='slow')).toEqual([{t:'slow',id:1,stage:1}]);
    core.confirmSlow(1,0); // a notification about a completed stage is stale
    expect(messages.filter(m=>m.t==='stalled')).toEqual([]);
    core.confirmSlow(1,1);
    expect(messages.filter(m=>m.t==='stalled')).toEqual([{t:'stalled',id:1,stage:1,at:2500}]);
    sinkB.onmessage?.(new MessageEvent('message', { data:{type:'inc.channel.event',channelId:'b',payload:{type:'block',t0:512,frames:2,pcm:new Float32Array([0,0,Infinity,0])}} }));
    expect(messages).toContainEqual({t:'done',id:1,ms:[null],error:'invalid block reply',stage:1});
  } finally { core.cancel(); vi.advanceTimersByTime(250); vi.useRealTimers(); }
});

it('shares a timeout monitor across bursts and drops stale slow-stage notifications', () => {
  vi.useFakeTimers();
  try {
    const {core,messages,sinkA} = fixture();
    for (let i=0; i<10; i++) {
      core.start(i, stages, {...block,t0:(i+1)*512,slowAfterMs:1500});
      if (i<2) core.cancel();
    }
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1500);
    const alert = messages.find((m): m is Extract<WorkerHostMessage, {t:'slow'}> => m.t==='slow');
    expect(alert).toBeDefined();
    if (!alert) return;
    expect(alert.stage).toBe(0);
    sinkA.onmessage?.(new MessageEvent('message', { data:{type:'inc.channel.event',channelId:'a',payload:{type:'block',t0:(alert.id+1)*512,frames:2,pcm:new Float32Array(4)}} }));
    core.confirmSlow(alert.id,alert.stage);
    expect(messages.some(m=>m.t==='stalled')).toBe(false);
    vi.advanceTimersByTime(1750);
    expect(messages.filter((m) => m.t === 'done' && m.error === 'chain timed out')).toHaveLength(8);
    vi.advanceTimersByTime(250);
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it('fails an active chain on channel closure and never treats the late reply as control traffic', async () => {
  const {core,messages,a} = fixture();
  core.start(1,stages,block);
  a.postMessage({type:'inc.channel.closed',channelId:'a',reason:'revoked'});
  await vi.waitFor(() => expect(messages.some(m => m.id === 1)).toBe(true));
  a.postMessage({type:'inc.channel.event',channelId:'a',payload:{type:'block',t0:512,frames:2,pcm:new Float32Array(4),ms:1}});
  await wait();
  expect(messages).toContainEqual({t:'done',id:1,ms:[],error:'channel closed'});
  expect(messages.filter(m => m.t === 'sink')).toEqual([{t:'sink',sink:0,message:{type:'inc.channel.closed',channelId:'a',reason:'revoked'}}]);
});

it('retires active and queued chains that use a revoked shaped insert', () => {
  const {core,messages,sinkA,sinkB} = fixture();
  const shaped = [stages[0]!, {...stages[1]!,slot:{mix:.5}}];
  core.start(1, shaped, block);
  receiveBlock(sinkA, 'a', new Float32Array(4));
  core.start(2, shaped, {...block,t0:1024});
  const closed = {type:'inc.channel.closed',channelId:'b',reason:'revoked'};
  sinkB.onmessage?.(new MessageEvent('message', {data:closed}));
  receiveBlock(sinkB, 'b', new Float32Array(4));
  receiveBlock(sinkA, 'a', new Float32Array(4), 1024);
  expect(messages).toEqual([
    {t:'done',id:1,ms:[null],error:'channel closed'},
    {t:'done',id:2,ms:[],error:'channel closed'},
    {t:'sink',sink:1,message:closed},
  ]);
});


it('accepts a valid block without optional timing and forwards the mixer token', async () => {
  const {core,messages,a,peer} = fixture();
  const mix = peer(), output = vi.fn(); mix.port2.onmessage = e => output(e.data); core.attachMixer(mix.port1);
  a.onmessage = () => a.postMessage({type:'inc.channel.event',channelId:'a',payload:{type:'block',t0:512,frames:2,pcm:new Float32Array([1,2,3,4])}});
  core.start(9,stages.slice(0,1),{...block,direct:true,token:123});
  await vi.waitFor(() => { expect(output).toHaveBeenCalled(); expect(messages.some(m => m.id === 9)).toBe(true); });
  expect(output).toHaveBeenCalledWith({t:'blk',track:0,t0:512,token:123,data:new Float32Array([1,2,3,4])});
  expect(messages).toContainEqual({t:'done',id:9,ms:[null]});
});

it('cancels only the requested track and leaves other chains in flight', async () => {
  const {core,messages,a,b} = fixture();
  a.onmessage = () => {};
  b.onmessage = ({data}) => b.postMessage({type:'inc.channel.event',channelId:'b',payload:{type:'block',t0:data.payload.t0,frames:2,pcm:new Float32Array(4)}});
  core.start(1,stages.slice(0,1),block);
  core.start(2,stages.slice(1),{...block,track:1});
  core.cancel(0);
  await vi.waitFor(() => expect(messages.some(m => m.id === 2)).toBe(true));
  expect(messages).toContainEqual({t:'done',id:1,ms:[],error:'cancelled'});
  expect(messages).toContainEqual({t:'done',id:2,ms:[null],pcm:new Float32Array(4)});
});

it('retires a cancelled worker job once and consumes its late reply', () => {
  vi.useFakeTimers();
  const {core,messages,sinkA,sinkB} = fixture();
  try {
    core.start(1,[stages[0]!, {...stages[1]!,slot:{ms:'mid'}}],block);
    receiveBlock(sinkA, 'a', new Float32Array(4));
    core.cancelJobs([1,1,2]);
    receiveBlock(sinkB, 'b', new Float32Array(4));
    expect(messages).toEqual([{t:'done',id:1,ms:[null],error:'cancelled'}]);
    expect(vi.getTimerCount()).toBe(0);
  } finally { core.cancel(); vi.useRealTimers(); }
});

it('returns PCM to the caller if no mixer generation token was supplied', async () => {
  const {core,messages,a,peer} = fixture();
  const mix = peer(), output = vi.fn(); mix.port2.onmessage = e => output(e.data); core.attachMixer(mix.port1);
  a.onmessage = () => a.postMessage({type:'inc.channel.event',channelId:'a',payload:{type:'block',t0:512,frames:2,pcm:new Float32Array([1,2,3,4])}});
  core.start(10,stages.slice(0,1),{...block,direct:true});
  await vi.waitFor(() => expect(messages.some(m => m.id === 10)).toBe(true));
  expect(messages).toContainEqual({t:'done',id:10,ms:[null],pcm:new Float32Array([1,2,3,4])});
  expect(output).not.toHaveBeenCalled();
});
