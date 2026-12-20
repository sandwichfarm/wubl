import { afterEach, expect, it, vi } from 'vitest';
import type { DeviceHandle } from '@wubl/host';
import { PROTOCOL_VERSION, type Hello } from '@wubl/protocol';
import type { Session } from '../src/audio/sessions.ts';
import { ChannelResume } from '../src/audio/restore-channel.ts';

const hello: Hello = { type:'hello', role:'instrument', protocol:PROTOCOL_VERSION, name:'Poly', pages:[], params:[], encodings:['f32'] };
function recovering() {
  vi.useFakeTimers();
  let reconnect!: (reason:string, times:readonly number[]) => void;
  let connected!: () => void;
  const original: DeviceHandle = {
    instanceId:'p1', hash:'a'.repeat(64), frame:{} as HTMLIFrameElement, send:vi.fn(), close:vi.fn(),
    onMessage:vi.fn(), onClosed:vi.fn(), onReconnecting:cb => { reconnect = cb; }, onReconnected:cb => { connected = cb; },
  };
  const session: Session = {
    info:{ instanceId:'p1', status:'streaming', kind:'poly', track:0, slot:0, hello },
    handle:original, encoding:'f32', ready:true, outstanding:1, lastReply:0, lastBlockAt:0,
    blocks:50, sent:new Set(), msAvg:1, msPeak:1.2, slowSince:null,
  };
  const active = vi.fn(() => true);
  const failed = vi.fn(), abandoned = vi.fn();
  const recovery = new ChannelResume(session, active, abandoned, failed);
  reconnect('worker failed', [512]);
  return {session,original,failed,abandoned,recovery,active,connected};
}
afterEach(() => vi.useRealTimers());

it('keeps the existing processor and clones temporarily borrowed sidechain buffers before replay', () => {
  const {session,original,failed,abandoned,recovery,connected} = recovering();
  expect(abandoned).toHaveBeenCalledWith([512]);
  const sidechain = new Float32Array([1, 2]);
  session.handle.send({type:'state.set',state:{params:{cutoff:800}}});
  session.handle.send({type:'render',sidechain,t0:1024});
  sidechain.fill(0);
  connected();
  expect(original.send).not.toHaveBeenCalled();
  expect(recovery.consume(structuredClone(hello))).toBe(true);
  expect(original.send).toHaveBeenCalledTimes(2);
  expect(original.send).toHaveBeenNthCalledWith(1, {type:'state.set',state:{params:{cutoff:800}}});
  expect(original.send).toHaveBeenNthCalledWith(2, {type:'render',sidechain:new Float32Array([1,2]),t0:1024});
  expect(session.handle).toBe(original);
  expect(recovery.resumed).toBe(1);
  expect(recovery.consume(hello)).toBe(false);
  vi.runAllTimers();
  expect(failed).not.toHaveBeenCalled();
});

it('cancels replacement on removal without sending to a stale frame', () => {
  const {session,original,failed,connected} = recovering();
  session.handle.send({type:'render',t0:1024});
  session.handle.close();
  connected();
  vi.runAllTimers();
  expect(original.close).toHaveBeenCalledOnce();
  expect(original.send).not.toHaveBeenCalled();
  expect(failed).not.toHaveBeenCalled();
});

it.each(['timeout','too early','queue','changed','removed','offline','samples'] as const)(
  'ends a failed recovery without crediting a block on %s', reason => {
    const {session,original,failed,active,recovery,connected} = recovering();
    session.handle.send({type:'render',t0:1024});
    if (reason==='removed') active.mockReturnValue(false);
    if (reason!=='too early') connected();
    if (reason==='queue') for (let i=0;i<32;i++) session.handle.send({type:'render',t0:1536+i*512});
    else if (reason==='offline') session.handle.send({type:'configure'});
    else if (reason==='samples') session.handle.send({type:'sample.load'});
    else if (reason!=='timeout') expect(recovery.consume(reason==='changed' ? {...hello,name:'Other'} : hello)).toBe(true);
    vi.runAllTimers();
    expect(original.send).not.toHaveBeenCalled();
    expect(original.close).toHaveBeenCalledOnce();
    expect(failed).toHaveBeenCalledOnce();
  },
);
