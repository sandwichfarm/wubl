import { expect, it } from 'vitest';
import { readWorkerMessage } from '../src/worker-protocol.ts';

it.each([
  null, 'pong', { t:'watch', id:42 },
  { t:'pong', id:'42' }, { t:'pong', id:Number.MAX_SAFE_INTEGER + 1 },
  { t:'device', channel:'x' }, { t:'device', channel:'', payload:null },
  { t:'callerTimed' }, { t:'callerTimed', channel:'' },
  { t:'cancelOffline' }, { t:'cancelOffline', epoch:0 }, { t:'cancelOffline', epoch:1.5 },
  { t:'pull', channel:'a', payload:null }, { t:'pull',id:3,channel:'',payload:{type:'render'} },
  { t:'slow', id:42, stage:0.5 }, { t:'stalled', id:'42', stage:0 },
  { t:'done', id:42, ms:[null, Infinity] },
  { t:'done', id:42, ms:[1], stage:'1' },
  { t:'done', id:42, ms:[1], pcm:new Uint8Array(4) },
])('rejects invalid sink replies before they can release jobs or reset the heartbeat (%#)', message => {
  expect(readWorkerMessage(message)).toBeNull();
});

it('allows only bounded clocked renders as stage pulls and keeps ordinary payloads opaque', () => {
  const input = Float32Array.of(0.25, -0.5);
  const payload = {type:'render',frames:1,t0:0,events:[],bpm:120,playing:false,input};
  const pull = { t:'pull',id:1,channel:'one',payload };
  expect(readWorkerMessage({...pull, other:true})).toStrictEqual(pull);
  for (const bad of [{type:'block'}, {t0:-1}, {t0:Number.MAX_SAFE_INTEGER}, {frames:8193}, {events:0},
    {bpm:NaN}, {bpm:'120'}, {bpm:0}, {playing:null}]) {
    expect(readWorkerMessage({...pull,payload:{...payload,...bad}})).toBeNull();
  }
  const control = {t:'device',channel:'one',payload:{type:'load',data:input}};
  const message = readWorkerMessage({...control,other:true});
  expect(message).toStrictEqual(control);
  expect(message?.t === 'device' && message.payload).toBe(control.payload);
});

it('preserves Float32Array identity and nullable stage timing without forwarding unrelated fields', () => {
  const pcm = Float32Array.of(0.25, -0.5);
  const reply = readWorkerMessage({ t:'done', id:42, ms:[1.25, null], pcm, extra:'ignored' });
  expect(reply).toEqual({ t:'done', id:42, ms:[1.25, null], pcm });
  expect(reply?.t === 'done' && reply.pcm).toBe(pcm);
});

it('delivers slow and stalled notices with their matching job and stage only', () => {
  const slow = { t:'slow', id:9, stage:0 };
  const stalled = { ...slow, t:'stalled', at:1234 };
  expect(readWorkerMessage({ ...slow, at:5 })).toEqual(slow);
  expect(readWorkerMessage({ ...stalled, payload:'stale' })).toEqual(stalled);
  expect(readWorkerMessage({ ...stalled, stage:0.5 })).toBeNull();
});
