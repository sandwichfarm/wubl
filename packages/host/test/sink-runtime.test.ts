import { afterEach, expect, it, vi } from 'vitest';
import { dedicatedWorkerScope, startRuntimeWorker } from '@kehto/shell';
import { DeviceHost, type DeviceHandle } from '../src/index.ts';
import { record } from '../src/device-payload.ts';
import { WUBL_FLOW } from '@wubl/protocol';

// A frame and a dedicated worker each get their own real MessagePort. No DOM,
// microphone or external origin is needed. The shell, runtime and workers run
// their production code and the host does not see either processor's port.
const links: MessageChannel[] = [];
const handles: DeviceHandle[] = [];
let host: DeviceHost | undefined;

function link() {
  const pair = new MessageChannel();
  links.push(pair);
  return pair;
}

afterEach(async () => {
  for (const handle of handles.splice(0)) handle.close();
  // The stats round trip drains both revocations before the emulated worker
  // global disappears or another runtime reuses the same fixture window ids.
  if (host?.runtimePlacement === 'worker') await host.getRuntimeWorkerStats();
  host?.['bridge'].destroy();
  host = undefined;
  for (const pair of links.splice(0)) {
    pair.port1.close();
    pair.port2.close();
  }
  vi.unstubAllGlobals();
});

function processor() {
  const {port1,port2} = link();
  const messages: Record<string, unknown>[] = [];
  port1.onmessage = event => messages.push(event.data);
  const win = { length:0, postMessage:vi.fn() };
  const frame = Object.assign(new EventTarget(), {
    contentWindow:win, sandbox:{}, dataset:{}, setAttribute:vi.fn(), remove:vi.fn(),
    getAttribute: () => 'no-referrer',
    ownerDocument: { querySelectorAll: (selector: string) => [
      { content:selector.includes('referrer') ? 'no-referrer' : "frame-src 'none'" },
    ] },
  });
  Object.defineProperty(frame, 'srcdoc', { set() {
    window.dispatchEvent(Object.assign(new Event('message'), {
      source:win, data:{ type:'napplet.hello' }, origin:'null', ports:[port2],
    }));
  } });
  const reply = (pull: Record<string, unknown>, pcm: Float32Array, t0 = pull.start) => {
    const payload = {type:'block', t0, frames:2, pcm};
    port1.postMessage({type:'flow.pull.result', flowId:pull.flowId, id:pull.id, payload}, [pcm.buffer]);
  };
  return {frame, messages, reply, port:port1};
}

async function workerHost(mode: 'combined' | 'sink' | 'runtime') {
  const worker = link();
  vi.stubGlobal('self',worker.port2);
  worker.port2.start();
  if (mode === 'combined') await import('../src/runtime-sink-worker.ts');
  else if (mode === 'runtime') startRuntimeWorker(dedicatedWorkerScope());
  else await import('../src/sink-worker.ts');
  vi.stubGlobal('Worker',class {
    constructor() {
      return Object.assign(worker.port1, {terminate: () => worker.port1.close()});
    }
  });
  vi.stubGlobal('window',new EventTarget());
  const instrument = processor(), effect = processor();
  const frames = [instrument.frame, effect.frame];
  vi.stubGlobal('document', { createElement: (tag: string) => tag === 'div' ? {append:vi.fn()} : frames.shift() });
  const studio = new DeviceHost(document.createElement('div'), {sinkWorker:mode !== 'runtime',runtimeWorker:mode !== 'sink'});
  host = studio;
  expect(studio.runtimePlacement).toBe(mode === 'sink' ? 'main' : 'worker');
  for (const title of ['instrument','effect']) {
    handles.push(await studio.mount(title, '<html><head></head><body></body></html>', { title, timeoutMs:2000 }));
  }
  await vi.waitFor(() => {
    for (const guest of [instrument, effect]) {
      expect(guest.messages).toEqual([{type:'flow.opened',flowId:expect.any(String),...WUBL_FLOW}]);
    }
  });
  const stages = handles.map(handle => ({handle, events:[]}));
  return {studio, instrument, effect, stages};
}

it.each(['sink','combined'] as const)('runs two bound processors through the %s worker', async mode => {
  const {studio, instrument, effect, stages} = await workerHost(mode);
  const done = vi.fn();
  const block = { track:0,t0:512,frames:2,bpm:120,playing:true,direct:false };
  const configure = {type:'configure',encoding:'f32'};
  stages[0]!.handle.send(configure);
  expect(studio.sendChain(stages,block,done)).toBe(true);
  await vi.waitFor(() => expect(instrument.messages).toHaveLength(3));
  const open = instrument.messages[0]!;
  const pull = instrument.messages[2]!;
  expect(instrument.messages[1]).toEqual({type:'flow.signal',flowId:open.flowId,payload:configure});
  expect(pull).toEqual({
    type:'flow.pull',flowId:open.flowId,id:expect.any(String),start:512,length:2,
    payload:{type:'render',t0:512,frames:2,bpm:120,playing:true,events:[]},
  });
  const original = Float32Array.of(0.01,-0.5,0.42,0.6);
  const dry = original.slice();
  effect.reply(pull, new Float32Array(4));
  instrument.reply(pull, dry);
  expect(dry.byteLength).toBe(0);
  instrument.reply(pull, new Float32Array(4));
  await vi.waitFor(() => expect(effect.messages).toHaveLength(2));
  expect(effect.messages[1]).toMatchObject({type:'flow.pull',start:512,length:2,payload:{input:original}});
  const wet = Float32Array.of(0.24,-0.27,0.47,0.34);
  effect.reply(effect.messages[1]!,wet.slice());
  await vi.waitFor(() => expect(done).toHaveBeenCalledExactlyOnceWith({ms:[null,null],pcm:wet}));

  expect(studio.sendChain(stages,{...block,t0:1024},done)).toBe(true);
  await vi.waitFor(() => expect(instrument.messages[3]?.type).toBe('flow.pull'));
  studio.cancelChains(0);
  const cancelled = instrument.messages[3]!;
  await vi.waitFor(() => expect(instrument.messages[4]).toEqual({
    type:'flow.cancel',flowId:open.flowId,pullId:cancelled.id,reason:'cancelled',
  }));
  instrument.reply(cancelled, new Float32Array(4));
  expect(studio.sendChain(stages,{...block,t0:1536},done)).toBe(true);
  await vi.waitFor(() => expect(instrument.messages[5]?.type).toBe('flow.pull'));
  instrument.reply(instrument.messages[5]!, new Float32Array(4), 1535);
  await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(3));
  expect(done.mock.calls[1]![0]).toEqual({ms:[],error:'cancelled'});
  expect(done.mock.calls[2]![0]).toEqual({ms:[],error:'invalid block reply',stage:0});
  expect(effect.messages).toHaveLength(2);
  expect(studio.sinkWorkerFailures).toBe(0);
});

it('preserves aliased inputs and historical PCM encoding through a worker-placed runtime', async () => {
  const { instrument, stages } = await workerHost('runtime');
  const {handle} = stages[0]!;
  const replies: unknown[] = [];
  handle.onMessage(value => replies.push(value));
  const render = {type:'render',frames:2,events:[],bpm:120,playing:false};
  const input = Float32Array.of(0.5,-1,0.3,1);
  const before = input.slice();
  handle.send({...render,t0:0,input,sidechain:new Float32Array(input.buffer)},true);
  input.fill(0);
  const encoded = 'AAEAAQABAAE=';
  handle.send({...render,t0:2,input:encoded});
  const owned = before.slice();
  handle.send({...render,t0:4,input:owned},true);
  expect(owned.byteLength).toBe(0);
  await vi.waitFor(() => expect(instrument.messages).toHaveLength(4));
  const [,first,second,third] = instrument.messages;
  expect(first).toMatchObject({type:'flow.pull',start:0,length:2,payload:{input:before,sidechain:before}});
  const payload = record(first?.payload);
  if (!(payload?.input instanceof Float32Array && payload.sidechain instanceof Float32Array)) throw Error('missing views');
  expect(payload.input.buffer).toBe(payload.sidechain.buffer);
  expect(second).toMatchObject({type:'flow.pull',start:2,length:2,payload:{input:encoded}});
  expect(third).toMatchObject({type:'flow.pull',start:4,length:2,payload:{input:before}});
  const response = {type:'block',t0:2,frames:2,pcm:encoded};
  instrument.port.postMessage({type:'flow.signal',flowId:second!.flowId,payload:response});
  instrument.port.postMessage({type:'flow.pull.result',flowId:second!.flowId,id:second!.id,payload:response});
  instrument.reply(first!,before.slice());
  instrument.reply(third!,before.slice());
  await vi.waitFor(() => expect(replies).toEqual([
    response,{type:'block',t0:0,frames:2,pcm:before},{type:'block',t0:4,frames:2,pcm:before},
  ]));
});
