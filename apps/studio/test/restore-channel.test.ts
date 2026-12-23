import { afterEach, expect, it, vi } from 'vitest';
import type { DeviceHandle } from '@wubl/host';
import { PROTOCOL_VERSION, type Hello } from '@wubl/protocol';
import { Studio } from '../src/audio/studio.ts';
import { LiveQuality } from '../src/audio/load.ts';
import type { Session } from '../src/audio/sessions.ts';
import { ChannelResume } from '../src/audio/restore-channel.ts';

const hello: Hello = { type:'hello', role:'instrument', protocol:PROTOCOL_VERSION, name:'Poly', pages:[], params:[], encodings:['f32'] };
function recovering(beforeDisconnect?: (session: Session) => void) {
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
  session.recovery = recovery;
  beforeDisconnect?.(session);
  reconnect('worker failed', [512]);
  return {session,original,failed,abandoned,recovery,active,connected,reconnect};
}
afterEach(() => vi.useRealTimers());

it('requires a clean remount if the fallback channel itself disconnects', () => {
  const {recovery,connected,reconnect,failed,original} = recovering();
  connected();
  expect(recovery.consume(hello)).toBe(true);
  recovery.events.restoreParams({cutoff:650});
  recovery.events.sent(1024, [{kind:'off', t:1024, note:60}]);
  reconnect('fallback channel failed', [1024]);
  expect(recovery.resumed).toBe(1);
  expect(failed).toHaveBeenCalledOnce();
  expect(original.close).toHaveBeenCalledOnce();
});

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

it.each(['before', 'after'])('keeps restored patch values when undo lands %s sink loss', when => {
  const studio = Object.assign(Object.create(Studio.prototype), {
    devices: new Map<string, Session>(), scheduler: { discardParams:vi.fn() }, flowCount:0, reconciledEvents:0,
  });
  const restore = () => studio.restoreState({ id:'p1', kind:'piano', params:{ quality:2, cutoff:960 } });
  const {session,original,recovery,connected} = recovering(s => {
    studio.devices.set('p1',s);
    s.info.kind = 'piano';
    s.quality = new LiveQuality(2);
    s.quality.reduced = true;
    const uncertain = s.quality.events(512, [
      {kind:'param',t:544,id:'cutoff',value:90}, {kind:'off',t:550,note:62},
    ]);
    s.recovery!.events.sent(512,uncertain);
    if (when === 'before') restore();
  });
  if (when === 'after') restore();
  studio.sendRender(session,{t0:1024, frames:512, events:[], bpm:120, playing:true});
  connected();
  expect(recovery.consume(structuredClone(hello))).toBe(true);
  expect(original.send).toHaveBeenNthCalledWith(1, {type:'state.set',state:{params:{quality:2,cutoff:960},device:null}});
  const render = vi.mocked(original.send).mock.calls[1]![0] as {events:unknown[]};
  expect(render.events).toContainEqual({kind:'off',t:1024,note:62});
  expect(render.events).not.toContainEqual(expect.objectContaining({id:'cutoff',value:90}));
  expect(render.events).not.toContainEqual(expect.objectContaining({id:'quality',value:1}));
  expect(session.quality?.reduced).toBe(false);
  expect(session.quality?.events(1536,[])).toEqual([]);
});

it('reasserts the last restored tier when the state message alone was lost', () => {
  const {recovery} = recovering(s => {
    s.quality = new LiveQuality(1);
    s.quality.reset(2);
  });
  expect(recovery.events.next(1024,[])).toEqual([{kind:'param',t:1024,id:'quality',value:2}]);
  expect(recovery.events.next(1536,[])).toEqual([]);
});

it.each([true,false])('ignores a withdrawn quality request when the last sent reduction was %s', reduced => {
  const quality = new LiveQuality(2);
  quality.reduced = reduced;
  quality.events(0, []);
  const { recovery } = recovering(s => {
    s.quality = quality;
    quality.reduced = !reduced;
  });
  quality.reduced = reduced;
  const live = (t: number) => recovery.events.next(t, quality.events(t, []));
  expect(live(1024)).toEqual([{kind:'param', t:1024, id:'quality', value:reduced ? 1 : 2}]);
  expect(live(1536)).toEqual([]);
});

it('applies a still-wanted policy change after the confirmed tier on the first new block', () => {
  const quality = new LiveQuality(2);
  const { recovery } = recovering(s => {
    s.quality = quality;
    quality.reduced = true;
  });
  const events = recovery.events.next(1024, quality.events(1024, []));
  expect(events.at(-1)).toEqual({kind:'param', t:1024, id:'quality', value:1});
  expect(quality.events(1536, [])).toEqual([]);
});

it('recovers parameters that appeared only in a lost state.set on the old endpoint', () => {
  const {recovery,connected,original,failed} = recovering(s => {
    const st = Object.assign(Object.create(Studio.prototype), {
      devices: new Map([['p1',s]]), scheduler:{discardParams:vi.fn()},
    });
    st.restoreState({id:'p1',kind:'poly',params:{detune:7}});
    vi.mocked(s.handle.send).mockClear(); // the closed endpoint dropped this message
  });
  connected();
  expect(recovery.consume(hello)).toBe(true);
  expect(failed).not.toHaveBeenCalled();
  expect(original.send).not.toHaveBeenCalled();
  expect(recovery.events.next(1024,[])).toEqual([{kind:'param',id:'detune',value:7,t:1024}]);
  expect(recovery.events.next(1536,[])).toEqual([]);
});

it('requests a remount if opaque processor state could have been lost', () => {
  const {failed,original} = recovering(s => {
    const st = Object.assign(Object.create(Studio.prototype), {
      devices:new Map([['p1',s]]), scheduler:{discardParams:vi.fn()},
    });
    st.restoreState({id:'p1',kind:'poly',params:{},state:'patch'});
  });
  expect(original.close).toHaveBeenCalledOnce();
  expect(failed).toHaveBeenCalledWith(expect.stringContaining('unconfirmed processor state'));
});
