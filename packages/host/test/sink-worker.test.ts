import { afterEach, expect, it, vi } from 'vitest';
import { handleSinkMessage, SinkWorkerCore } from '../src/sink-worker-core.ts';
import type { WorkerHostMessage } from '../src/worker-protocol.ts';

const block = { track:0, t0:512, frames:2, bpm:120, playing:true, direct:false };
const source = { channel:'a', events:[] };
const insert = { channel:'b', events:[] };
const stages = [source, insert];
const ports: MessagePort[] = [];
const cores: SinkWorkerCore[] = [];

function peer() {
  const pair = new MessageChannel();
  ports.push(pair.port1, pair.port2);
  return pair;
}

afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
  for (const port of ports.splice(0)) port.close();
  vi.useRealTimers();
});

function fixture() {
  const messages: WorkerHostMessage[] = [];
  const pulls: Extract<WorkerHostMessage, { t:'pull' }>[] = [];
  const post = vi.fn((message: WorkerHostMessage, transfer: Transferable[] = []) => {
    if (message.t === 'pull') pulls.push(structuredClone(message, { transfer }));
    else messages.push(message);
  });
  const core = new SinkWorkerCore(post);
  cores.push(core);
  return { core, messages, pulls, post };
}

function answer(core: SinkWorkerCore, id: number, channel: string, pcm: Float32Array, t0 = block.t0) {
  handleSinkMessage(core, { t:'result', id, channel, payload:{ type:'block', t0, frames:block.frames, pcm } });
}

it('asks for one processor at a time and returns complete PCM with the stage timings', () => {
  const {core,messages,pulls} = fixture();
  const events = [{ type:'noteOn', note:60, velocity:0.5 }];
  handleSinkMessage(core, { t:'chain', id:1, stages:[{...source, events}, insert], block });
  const render = { type:'render', t0:512, frames:2, bpm:120, playing:true };
  expect(pulls).toEqual([{ t:'pull', id:1, channel:'a', payload:{...render, events} }]);
  const pcm = Float32Array.of(1,2,3,4);
  core.result(1, 'a', {type:'block', t0:512, frames:2, pcm, ms:1});
  expect(pulls[1]).toEqual({ t:'pull', id:1, channel:'b', payload:{...render, events:[], input:Float32Array.of(1,2,3,4)} });
  expect(pcm.byteLength).toBe(0);
  const wet = Float32Array.of(2,4,6,8);
  core.result(1, 'b', {type:'block', t0:512, frames:2, pcm:wet, ms:2});
  expect(messages).toEqual([{t:'done',id:1,ms:[1,2],pcm:wet}]);
});

it('retains the dry buffer for a stereo blend and returns the blended stereo PCM', () => {
  const {core,messages,pulls,post} = fixture();
  const dry = Float32Array.of(2,4,6,8);
  core.start(1, [source, {...insert,slot:{mix:.25}}], block);
  answer(core, 1, 'a', dry);
  expect(pulls[1]).toMatchObject({channel:'b',payload:{input:dry}});
  expect(post.mock.calls[1]![1]).toEqual([]);
  expect(dry.byteLength).toBe(16);
  answer(core, 1, 'b', Float32Array.of(10,12,14,16));
  expect(messages).toEqual([{t:'done',id:1,ms:[null,null],pcm:Float32Array.of(4,6,8,10)}]);
});

it('hands off the original dry buffer after a fully dry insert to an unshaped effect', () => {
  const {core,messages,post} = fixture();
  const dry = Float32Array.of(1,2,3,4);
  core.start(1, [source, {...insert,slot:{mix:0}}, {channel:'c',events:[]}], block);
  answer(core, 1, 'a', dry);
  answer(core, 1, 'b', Float32Array.of(5,6,7,8));
  const [envelope, transfer] = post.mock.calls[2]!;
  expect(envelope).toMatchObject({t:'pull',channel:'c',payload:{input:dry}});
  expect(transfer).toEqual([dry.buffer]);
  expect(dry.byteLength).toBe(0);
  const wet = Float32Array.of(9,10,11,12);
  answer(core, 1, 'c', wet);
  expect(messages).toEqual([{t:'done',id:1,ms:[null,null,null],pcm:wet}]);
});

it('sends owned mid and side in sequence and delivers the recombined block to the mixer', async () => {
  const {core,messages,pulls,post} = fixture();
  const mix = peer(), output = vi.fn();
  mix.port2.onmessage = ({data}) => output(data);
  core.attachMixer(mix.port1);
  const dry = Float32Array.of(6,2,2,4);
  core.start(1, [source, {...insert,slot:{ms:'mid'}}, {channel:'c',events:[],slot:{ms:'side',mix:.5}}],
    {...block,direct:true,token:5});
  answer(core, 1, 'a', dry);
  answer(core, 1, 'b', Float32Array.of(6,10,5,7));
  answer(core, 1, 'c', Float32Array.of(0,4,1,3));
  expect(pulls[1]).toMatchObject({payload:{input:Float32Array.of(4,4,3,3)}});
  expect(pulls[2]).toMatchObject({payload:{input:Float32Array.of(2,2,-1,-1)}});
  expect(post.mock.calls[1]![1]).toHaveLength(1);
  expect(post.mock.calls[2]![1]).toHaveLength(1);
  expect(dry).toEqual(Float32Array.of(6,2,2,4));
  await vi.waitFor(() => expect(output).toHaveBeenCalledExactlyOnceWith({
    t:'blk',track:0,t0:512,token:5,data:Float32Array.of(10,6,6.5,5.5),
  }));
  expect(messages).toEqual([{t:'done',id:1,ms:[null,null,null]}]);
});

it('orders control with independent worker pulls and transfers direct output only to the mixer', async () => {
  const {core,messages,post} = fixture();
  const mix = peer(), output = vi.fn();
  mix.port2.onmessage = ({data}) => output(data);
  core.attachMixer(mix.port1);
  const control = {t:'device',channel:'a',payload:{type:'param',id:'gain',value:.5}} as const;
  handleSinkMessage(core, control);
  core.start(9,[source],{...block,direct:true,token:123});
  expect(post.mock.calls.map(([m]) => m.t)).toEqual(['device','pull']);
  const pcm = Float32Array.of(1,2,3,4);
  answer(core, 9, 'a', pcm);
  expect(pcm.byteLength).toBe(0);
  await vi.waitFor(() => expect(output).toHaveBeenCalledExactlyOnceWith({
    t:'blk',track:0,t0:512,token:123,data:Float32Array.of(1,2,3,4),
  }));
  expect(messages).toEqual([control,{t:'done',id:9,ms:[null]}]);
});

it('only transfers private input storage across the independent control link', () => {
  const {core,post} = fixture();
  const input = Float32Array.of(1,2,3,4);
  const render = {type:'render',t0:0,frames:2,input};
  core.device('a', {...render, sidechain:input.subarray(1)});
  core.device('a', {...render, input:input.subarray(1)});
  core.device('a', {...render, input:'AAEAAQABAAE='});
  core.device('a', render);
  expect(post.mock.calls.map(([,transfer]) => transfer)).toEqual([[],[],[],[input.buffer]]);
});

it.each([
  null, {type:'signal'}, {t0:'512'}, {t0:511}, {frames:3}, {ms:-1}, {ms:Infinity},
  {pcm:Float32Array.of(NaN,0,0,0)}, {pcm:Float32Array.of(1,0)}, {pcm:new Int16Array(4)},
])('rejects a malformed reply, retires once and consumes a later valid answer (%#)', patch => {
  const {core,messages,pulls} = fixture();
  core.start(1,stages,block);
  core.result(1,'a',patch && {type:'block',t0:512,frames:2,pcm:new Float32Array(4),...patch});
  answer(core, 1, 'a', new Float32Array(4));
  expect(messages).toEqual([{t:'done',id:1,ms:[],error:'invalid block reply',stage:0}]);
  expect(pulls).toHaveLength(1);
});

it('retires a valid late reply before the periodic chain timeout task can run', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { core, messages } = fixture();
  core.start(1, [source], block);
  vi.setSystemTime(Date.now() + 3000);
  answer(core, 1, 'a', new Float32Array(4));
  expect(messages).toEqual([{ t: 'done', id: 1, ms: [], error: 'chain timed out' }]);
});

it('fails an unexpected active route and ignores unknown job ids and late failures', () => {
  const {core,messages} = fixture();
  core.start(1,stages,block);
  answer(core, 2, 'a', new Float32Array(4));
  expect(messages).toEqual([]);
  answer(core, 1, 'b', new Float32Array(4));
  core.failure(1,'a','stale failure');
  expect(messages).toEqual([{t:'done',id:1,ms:[],error:'invalid block reply',stage:0}]);
});

it('does not attribute a failure from the wrong flow to the current insert', () => {
  const { core, messages } = fixture();
  core.start(1, stages, block);
  answer(core, 1, 'a', new Float32Array(4));
  core.failure(1,'a','stale failure');
  expect(messages).toEqual([{ t:'done', id:1, ms:[null], error:'invalid block reply', stage:1 }]);
});

it('attributes a malformed shaped stage and reports only an actually stalled active stage', () => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const {core,messages} = fixture();
  core.start(1,[source, {...insert,slot:{mix:.5}}],{...block,slowAfterMs:1500});
  answer(core, 1, 'a', new Float32Array(4));
  vi.advanceTimersByTime(1499);
  expect(messages).toEqual([]);
  vi.advanceTimersByTime(1);
  core.confirmSlow(1,0);
  expect(messages).toEqual([{t:'slow',id:1,stage:1}]);
  core.confirmSlow(1,1);
  expect(messages[1]).toEqual({t:'stalled',id:1,stage:1,at:2500});
  answer(core, 1, 'b', Float32Array.of(0,0,Infinity,0));
  expect(messages[2]).toEqual({t:'done',id:1,ms:[null],error:'invalid block reply',stage:1});
});

it('shares a timeout monitor across bursts and drops stale slow-stage notifications', () => {
  vi.useFakeTimers();
  const {core,messages} = fixture();
  for (let i=0; i<10; i++) {
    core.start(i, stages, {...block,t0:(i+1)*512,slowAfterMs:1500});
    if (i<2) core.cancel();
  }
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(1500);
  const notice = messages.find(m => m.t === 'slow');
  expect(notice).toMatchObject({id:2,stage:0});
  answer(core, 2, 'a', new Float32Array(4), 1536);
  core.confirmSlow(2,0);
  expect(messages.some(m=>m.t==='stalled')).toBe(false);
  vi.advanceTimersByTime(1750);
  expect(messages.filter(m => m.t === 'done' && m.error === 'chain timed out')).toHaveLength(8);
  expect(vi.getTimerCount()).toBe(0);
});

it('retires current and queued uses of a revoked insert without disturbing other flows', () => {
  const {core,messages} = fixture();
  const shaped = [source, {...insert,slot:{mix:.5}}];
  core.start(1, shaped, block);
  answer(core, 1, 'a', new Float32Array(4));
  core.start(2, shaped, {...block,t0:1024});
  core.start(3, [source], {...block,t0:1536});
  core.retire('unrelated');
  expect(messages).toEqual([]);
  handleSinkMessage(core,{t:'retire',channel:'b'});
  answer(core, 1, 'b', new Float32Array(4));
  answer(core, 2, 'a', new Float32Array(4), 1024);
  const pcm = Float32Array.of(0,1,1,0);
  answer(core, 3, 'a', pcm, 1536);
  expect(messages).toEqual([
    {t:'done',id:1,ms:[null],error:'channel closed'},
    {t:'done',id:2,ms:[],error:'channel closed'},
    {t:'done',id:3,ms:[null],pcm},
  ]);
});

it('cancels only the requested track and leaves other chains in flight', () => {
  const {core,messages} = fixture();
  core.start(1,[source],block);
  core.start(2,[insert],{...block,track:1});
  handleSinkMessage(core,{t:'cancel',track:0});
  answer(core, 1, 'a', new Float32Array(4));
  const pcm = new Float32Array(4);
  answer(core, 2, 'b', pcm);
  expect(messages).toEqual([{t:'done',id:1,ms:[],error:'cancelled'},{t:'done',id:2,ms:[null],pcm}]);
});

it('retires a cancelled worker job once and consumes its late reply', () => {
  vi.useFakeTimers();
  const {core,messages} = fixture();
  core.start(1,[source, {...insert,slot:{ms:'mid'}}],block);
  answer(core, 1, 'a', new Float32Array(4));
  handleSinkMessage(core, {t:'cancelJobs',ids:[1,1,2]});
  answer(core, 1, 'b', new Float32Array(4));
  expect(messages).toEqual([{t:'done',id:1,ms:[null],error:'cancelled'}]);
  expect(vi.getTimerCount()).toBe(0);
});

it('returns PCM to the caller if no mixer generation token was supplied', () => {
  const {core,messages} = fixture();
  const mix = peer();
  const output = vi.spyOn(mix.port1,'postMessage');
  core.attachMixer(mix.port1);
  core.start(10,[source],{...block,direct:true});
  const pcm = Float32Array.of(1,2,3,4);
  answer(core, 10, 'a', pcm);
  expect(messages).toEqual([{t:'done',id:10,ms:[null],pcm}]);
  expect(output).not.toHaveBeenCalled();
});

it('reserves every stage until cancellation drains and rejects old ids even after the clock is reused', () => {
  vi.useFakeTimers();
  const {core,messages,pulls} = fixture();
  core.start(1, stages, block);
  core.start(1, [insert], block);
  core.start(2, [insert], block);
  core.cancel();
  core.start(3, [source], block);
  const conflict = 'channel unavailable or block already in flight';
  expect(messages).toEqual([
    { t:'done', id:2, ms:[], error:conflict },
    { t:'done', id:1, ms:[], error:'cancelled' },
    { t:'done', id:3, ms:[], error:conflict },
  ]);
  vi.advanceTimersByTime(3000);
  core.start(4, [source], block);
  answer(core, 1, 'a', new Float32Array(4));
  const pcm = Float32Array.of(1, 0, 0, 1);
  answer(core, 4, 'a', pcm);
  expect(messages.at(-1)).toEqual({ t:'done', id:4, ms:[null], pcm });
  expect(pulls.map(p => p.id)).toEqual([1,4]);
  expect(vi.getTimerCount()).toBe(0);
});

it('withdraws a slow notice when another block advances the same flow, then rearms it', () => {
  vi.useFakeTimers();
  const {core,messages} = fixture();
  const confirm = () => handleSinkMessage(core, { t:'confirmSlow', id:1, stage:0 });
  core.start(1, [source], { ...block, slowAfterMs:500 });
  core.start(2, [source], { ...block, t0:1024, slowAfterMs:500 });
  vi.advanceTimersByTime(500);
  const notice = { t:'slow', id:1, stage:0 };
  expect(messages).toEqual([notice]);
  answer(core, 2, 'a', new Float32Array(4), 1024);
  confirm();
  vi.advanceTimersByTime(499);
  expect(messages).toHaveLength(2);
  expect(messages[1]).toMatchObject({ t:'done', id:2 });
  vi.advanceTimersByTime(1);
  expect(messages[2]).toEqual(notice);
  confirm();
  expect(messages[3]).toEqual({ t:'stalled', id:1, stage:0, at:Date.now() });
});

it('reports a broken insert link and refuses to reuse the abandoned frame', () => {
  const {core,messages,post} = fixture();
  core.start(1, stages, block);
  post.mockImplementationOnce(() => { throw Error('detached port'); });
  answer(core, 1, 'a', new Float32Array(4));
  answer(core, 1, 'b', new Float32Array(4));
  expect(messages).toEqual([{ t:'done', id:1, ms:[null], error:'send failed: Error: detached port' }]);
});

it('reports mixer delivery failure and closes the old port when the mixer is replaced', () => {
  const {core,messages} = fixture();
  const first = peer().port1;
  const close = vi.spyOn(first, 'close');
  vi.spyOn(first, 'postMessage').mockImplementation(() => { throw Error('mixer detached'); });
  const direct = { ...block, direct:true, token:42 };
  handleSinkMessage(core, { t:'mixer', port:first, transfer:true });
  core.start(1, [source], direct);
  answer(core, 1, 'a', new Float32Array(4));
  const replacement = peer().port1;
  const send = vi.spyOn(replacement, 'postMessage');
  handleSinkMessage(core, { t:'mixer', port:replacement, transfer:false });
  expect(close).toHaveBeenCalledOnce();
  const pcm = Float32Array.of(1, -1, 0, 0);
  core.start(2, [source], { ...direct, t0:1024 });
  answer(core, 2, 'a', pcm, 1024);
  expect(send).toHaveBeenCalledWith({ t:'blk', track:0, t0:1024, token:42, data:pcm }, []);
  expect(pcm.byteLength).toBe(16);
  expect(messages).toEqual([
    { t:'done', id:1, ms:[null], error:'mixer send failed: Error: mixer detached' },
    { t:'done', id:2, ms:[null] },
  ]);
});

it('isolates a failed pull from other active jobs and reports the affected stage', () => {
  const {core,messages} = fixture();
  core.start(1, stages, block);
  core.start(2, [source], { ...block, t0:1024 });
  answer(core, 1, 'a', new Float32Array(4));
  handleSinkMessage(core, {t:'failure',id:1,channel:'b',error:'processor declined'});
  const pcm = Float32Array.of(0, 1, 1, 0);
  answer(core, 2, 'a', pcm, 1024);
  expect(messages).toEqual([
    { t:'done', id:1, ms:[null], stage:1, error:'processor declined' },
    { t:'done', id:2, ms:[null], pcm },
  ]);
});

it('drops a closed liveness port and tolerates a close from a previous connection', () => {
  const {core} = fixture();
  const first = peer().port1, replacement = peer().port1;
  const close = vi.spyOn(replacement, 'close');
  handleSinkMessage(core, {t:'watch',port:first});
  core.attachLiveness(replacement);
  first.dispatchEvent(new Event('close'));
  expect(close).not.toHaveBeenCalled();
  replacement.dispatchEvent(new Event('close'));
  core.closeLiveness();
  expect(close).not.toHaveBeenCalled();
});

it('never retries a direct mixer delivery when reporting completion on a closed port', () => {
  vi.useFakeTimers();
  const {core,post} = fixture();
  const mix = peer();
  core.attachMixer(mix.port1);
  const delivered = vi.spyOn(mix.port1, 'postMessage');
  core.start(1, [source], { ...block, direct:true, token:42 });
  post.mockImplementationOnce(() => { throw Error('control port closed'); });
  answer(core, 1, 'a', new Float32Array(4));
  expect(delivered).toHaveBeenCalledOnce();
  expect(post).toHaveBeenLastCalledWith({ t:'done', id:1, ms:[null] }, []);
  vi.advanceTimersByTime(250);
  expect(vi.getTimerCount()).toBe(0);
  expect(post).toHaveBeenCalledTimes(2);
});

it('returns combined-worker credits on expiry, explicit cancellation and teardown', () => {
  vi.useFakeTimers();
  const flows = {send:vi.fn(),sendFromHost:vi.fn(),cancel:vi.fn(),control:vi.fn()};
  const post = vi.fn();
  const core = new SinkWorkerCore(post,flows);
  core.start(1, stages, {...block,slowAfterMs:5000});
  vi.advanceTimersByTime(5999);
  expect(flows.cancel).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  core.start(2, stages, {...block,t0:1024});
  core.cancelJobs([2]);
  core.start(3, stages, {...block,t0:1536});
  core.dispose();
  answer(core, 3, 'a', new Float32Array(4), 1536);
  expect(flows.cancel.mock.calls).toEqual([[1,'expired'],[2,'cancelled'],[3,'cancelled']]);
  expect(post.mock.calls.map(([m]) => m)).toEqual([
    {t:'slow',id:1,stage:0},
    {t:'done',id:1,ms:[],error:'chain timed out'},
    {t:'done',id:2,ms:[],error:'cancelled'},
  ]);
  expect(vi.getTimerCount()).toBe(0);
});
