import { afterEach, expect, it, vi } from 'vitest';
import { RINGS } from '@wubl/engine';
import type { DeviceHandle } from '@wubl/host';
import { ChannelResume } from '@wubl/host/recovery';
import { PROTOCOL_VERSION, type Hello } from '@wubl/protocol';
import { Studio } from '../src/audio/studio.ts';
import { LiveQuality } from '../src/audio/load.ts';
import type { Session } from '../src/audio/sessions.ts';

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
    s.info = { ...s.info, kind:'piano' };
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

function marker() {
  const parent = new Uint8Array(4 << 20).fill(55);
  parent.set([201, 11, 22, 33, 202], 455);
  const bytes = parent.subarray(456, 459);
  return { parent, bytes };
}

function eventBlock(t0: number, bytes: Uint8Array) {
  return { type:'render', t0, bpm:130, frames:512, playing:true,
    events:[{ kind:'data', t:t0, data:{ fields:[bytes, bytes] } }] };
}

it('queues exact event snapshots through stalled hello and isolates messages sharing a parent', () => {
  const { session, connected, recovery, original, failed, reconnect } = recovering();
  const { parent, bytes } = marker();
  for (let i = 0; i < 32; i++) session.handle.send(eventBlock(512 * i, bytes));
  expect(recovery['queuedBytes']).toBeLessThan(32768);
  connected();
  vi.advanceTimersByTime(499);
  expect(original.send).not.toHaveBeenCalled();
  parent.fill(0);
  structuredClone(parent.buffer, { transfer: [parent.buffer] });
  expect(recovery.consume(hello)).toBe(true);
  const stores = new Set<ArrayBufferLike>();
  for (const [i, [message]] of vi.mocked(original.send).mock.calls.entries()) {
    const block = message as ReturnType<typeof eventBlock>;
    expect(block.t0).toBe(512 * i);
    const [first, second] = block.events[0]!.data.fields;
    expect(first).toBe(second);
    expect([...first!]).toEqual([11, 22, 33]);
    expect(first!.byteOffset).toBe(0);
    expect(first!.buffer.byteLength).toBe(3);
    stores.add(first!.buffer);
  }
  expect(stores.size).toBe(32);
  expect(recovery['queuedBytes']).toBe(0);
  expect(recovery['pending']).toBeUndefined();
  expect(failed).not.toHaveBeenCalled();
  reconnect('fallback lost', []);
  expect(failed).toHaveBeenCalledOnce();
});

it.each(['input', 'sidechain'])('keeps the original %s attached and queues only its exact borrowed span', plane => {
  const { session, connected, recovery, original } = recovering();
  const { bytes } = marker();
  const pcm = new Float32Array(4096).fill(.25);
  session.handle.send({ ...eventBlock(512, bytes), [plane]:pcm.subarray(1024, 2048) }, plane === 'input');
  expect(pcm.byteLength).toBe(16384);
  pcm.fill(-.25);
  connected();
  recovery.consume(hello);
  const payload = vi.mocked(original.send).mock.calls[0]![0] as Record<string, Float32Array>;
  expect(payload[plane]!.buffer.byteLength).toBe(4096);
  expect(payload[plane]!.every(v => v === .25)).toBe(true);
});

it.each(['timeout', 'cancel', 'dispose', 'rejected', 'withdrawn', 'mismatch', 'bytes', 'count'])(
  'clears queued storage and unresolved transitions on %s', mode => {
    const { session, connected, recovery, original, failed, active } = recovering(s => {
      s.recovery!.events.sent(0, [{ kind:'on', t:0, note:60, vel:.75 }]);
    });
    const { bytes } = marker();
    session.handle.send(eventBlock(512, bytes));
    session.handle.send(eventBlock(1024, bytes));
    connected();
    if (mode === 'timeout') vi.advanceTimersByTime(500);
    if (mode === 'cancel') recovery.cancel();
    if (mode === 'dispose') session.handle.close();
    if (mode === 'rejected' || mode === 'withdrawn') {
      vi.mocked(original.send).mockImplementationOnce(() => {
        if (mode === 'rejected') throw Error('refused');
        active.mockReturnValue(false);
      });
      recovery.consume(hello);
    }
    if (mode === 'mismatch') recovery.consume({ ...hello, name:'Other' });
    if (mode === 'bytes') {
      for (let i = 0; i < 2; i++) session.handle.send({ type:'state.set', state:new Uint8Array(2 << 20) });
    }
    if (mode === 'count') for (let i = 0; i < 31; i++) session.handle.send(eventBlock(1536 + i * 512, bytes));
    expect(recovery['pending']).toBeUndefined();
    expect(recovery['queuedBytes']).toBe(0);
    expect(recovery.events.next(2048, [])).toEqual([]);
    expect(recovery.consume(hello)).toBe(false);
    expect(original.send).toHaveBeenCalledTimes(mode === 'rejected' || mode === 'withdrawn' ? 1 : 0);
    expect(failed).toHaveBeenCalledTimes(['cancel', 'dispose', 'withdrawn'].includes(mode) ? 0 : 1);
  },
);

it('refuses changed discriminators and cancels before any reentrant staging can publish', () => {
  for (const changed of [true, false]) {
    const { session, failed, recovery } = recovering();
    const temporary = session.handle;
    const get = vi.fn(() => 'render');
    const invalid = Object.defineProperty({}, 'type', { get, enumerable:true });
    const nested = new Proxy({ type:'state.set', state:null }, {
      getOwnPropertyDescriptor(target, key) {
        temporary.send({ type:'state.get', id:'reentered' });
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    temporary.send(changed ? invalid : nested);
    expect(get).not.toHaveBeenCalled();
    expect(recovery['pending']).toBeUndefined();
    expect(recovery['queuedBytes']).toBe(0);
    expect(failed).toHaveBeenCalledOnce();
    temporary.send({ type:'state.get', id:'stale' });
    expect(recovery['pending']).toBeUndefined();
  }
});

it.each(['missing', 'hidden', 'configure', 'sample.load', 'state.get'])(
  'refuses a missing or changing %s discriminator and releases earlier queue entries', type => {
    const { session, failed, recovery, original, connected } = recovering();
    session.handle.send({ type:'state.get', id:'earlier' });
    let count = 0;
    const changing = new Proxy({ type:'state.set', state:null }, {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'type' && ++count > 1) return { enumerable:true, configurable:true, value:type };
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    const hidden = Object.defineProperty({ state:null }, 'type', { value:'state.set' });
    session.handle.send(type === 'hidden' ? hidden : type === 'missing' ? { state:null } : changing);
    connected();
    expect(recovery.consume(hello)).toBe(false);
    expect(original.send).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledOnce();
    expect(recovery['pending']).toBeUndefined();
    expect(recovery['queuedBytes']).toBe(0);
    expect(recovery.resumed).toBe(0);
  },
);

it.each(['before', 'after'])('keeps unresolved releases across a valid merged patch %s hello', phase => {
  const { recovery, connected, failed } = recovering(s => {
    s.recovery!.events.sent(0, [{ kind:'panic', t:0 }, { kind:'off', t:1, note:60 }]);
  });
  connected();
  if (phase === 'after') expect(recovery.consume(hello)).toBe(true);
  recovery.events.restoreParams(Object.fromEntries(Array.from({ length:257 }, (_, i) => [String(i), 1])));
  if (phase === 'before') expect(recovery.consume(hello)).toBe(true);
  expect(failed).not.toHaveBeenCalled();
  expect(recovery.events.next(512, [])).toEqual([{kind:'panic', t:512}, {kind:'off', t:512, note:60}]);
});

it.each(['before', 'after'])('requires a clean remount for an invalid patch %s an empty hello', phase => {
  const { recovery, connected, failed, original } = recovering(s => {
    s.recovery!.events.sent(0, [{ kind:'off', t:0, note:60 }]);
  });
  connected();
  if (phase === 'after') expect(recovery.consume(hello)).toBe(true);
  recovery.events.restoreParams({ '':.5 });
  expect(failed).toHaveBeenCalledOnce();
  expect(original.close).toHaveBeenCalledOnce();
  expect(original.send).not.toHaveBeenCalled();
  expect(recovery.events.next(512, [])).toEqual([]);
  expect(recovery.consume(hello)).toBe(false);
  expect(recovery['pending']).toBeUndefined();
});

it.each(['cancel', 'hello'])('cannot publish while a later snapshot invokes a nested %s', action => {
  const { recovery, original, session, failed, connected } = recovering();
  connected();
  session.handle.send({ type:'state.get', id:'earlier' });
  const state = new Proxy({}, {
    ownKeys() {
      if (action === 'cancel') recovery.cancel();
      else recovery.consume(hello);
      return [];
    },
  });
  session.handle.send({ type:'state.set', state });
  expect(original.send).not.toHaveBeenCalled();
  expect(failed).toHaveBeenCalledTimes(action === 'hello' ? 1 : 0);
  expect(recovery['pending']).toBeUndefined();
  expect(recovery['queuedBytes']).toBe(0);
  expect(recovery.consume(hello)).toBe(false);
});

it.each(['merged', 'ordinary', 'accepted'])('charges only admitted edits and remounts on a %s recovery refusal', mode => {
  const { session, connected, recovery, original } = recovering(s => {
    if (mode !== 'ordinary') s.recovery!.events.sent(0, [{ kind:'off', t:0, note:60 }]);
  });
  connected();
  expect(recovery.consume(hello)).toBe(true);
  const job = { owner:session, interrupted:false };
  const stopDevice = vi.fn(), dispatchError = vi.fn(), retireRequests = vi.fn();
  const studio = Object.assign(Object.create(Studio.prototype), {
    inputs:[], jobs:new Map([[1024 * RINGS, job]]), stopDevice, dispatchError, retireRequests,
    reconciledEvents:0, flowCount:0,
  });
  const data = new Uint8Array(mode === 'accepted' ? 8 : 65480);
  const request = { type:'render', t0:1024, frames:512, bpm:120, playing:true,
    events:[{ kind:'data', t:1024, data }] };
  vi.mocked(original.send).mockImplementation(() => {
    if (mode === 'ordinary') throw Error('unavailable');
    if (mode === 'merged') throw Error('recovered events exceed device limit');
  });
  studio.sendRender(session, request);
  expect(original.send).toHaveBeenCalledOnce();
  const edits = mode === 'ordinary' ? [] : [{ kind:'off', t:1024, note:60 }];
  expect(vi.mocked(original.send).mock.calls[0]![0]).toMatchObject({ events:[...edits, ...request.events] });
  expect(job.interrupted).toBe(mode !== 'accepted');
  expect(retireRequests).toHaveBeenCalledTimes(mode === 'accepted' ? 0 : 1);
  expect(stopDevice).toHaveBeenCalledTimes(mode === 'merged' ? 1 : 0);
  expect(dispatchError).toHaveBeenCalledTimes(mode === 'ordinary' ? 1 : 0);
  expect(studio.reconciledEvents).toBe(mode === 'accepted' ? 1 : 0);
  expect(studio.flowCount).toBe(mode === 'accepted' ? 1 : 0);
  if (mode !== 'accepted') {
    const [owns] = retireRequests.mock.calls[0]!;
    expect(owns(session, job)).toBe(true);
    expect(owns(session, {})).toBe(mode === 'merged');
    expect(owns({}, job)).toBe(false);
  }
});

it.each(['full', 'later failure', 'accepted'])('distinguishes queue admission from later replay on %s', outcome => {
  const { session, failed, recovery, original, connected } = recovering(s => {
    s.recovery!.events.sent(0, [{ kind:'off', t:0, note:60 }]);
  });
  const studio = Object.assign(Object.create(Studio.prototype), { reconciledEvents:0, flowCount:0 });
  if (outcome === 'full') {
    for (let i = 0; i < 32; ++i) session.handle.send({ type:'state.get', id:String(i) });
  }
  studio.sendRender(session, { t0:1024, frames:512, bpm:120, playing:true, events:[] });
  expect(studio.reconciledEvents).toBe(outcome === 'full' ? 0 : 1);
  expect(original.send).not.toHaveBeenCalled();
  if (outcome === 'later failure') vi.mocked(original.send).mockImplementationOnce(() => { throw Error('closed'); });
  connected();
  expect(recovery.consume(hello)).toBe(outcome !== 'full');
  expect(failed).toHaveBeenCalledTimes(outcome === 'accepted' ? 0 : 1);
  expect(studio.reconciledEvents).toBe(outcome === 'full' ? 0 : 1);
  expect(recovery['pending']).toBeUndefined();
  expect(recovery['queuedBytes']).toBe(0);
});

it.each(['offline', 'replaced'])('propagates %s refusal without stopping another owner', mode => {
  const { session, connected, recovery, original } = recovering();
  connected();
  expect(recovery.consume(hello)).toBe(true);
  vi.mocked(original.send).mockImplementationOnce(() => { throw Error('unavailable'); });
  const owner = mode === 'offline' ? session : { ...session };
  const stopDevice = vi.fn(), retireRequests = vi.fn();
  const studio = Object.assign(Object.create(Studio.prototype), {
    jobs:new Map([[0, {owner}]]), exporting:mode === 'offline', stopDevice, retireRequests,
  });
  const request = { t0:0, frames:512, events:[], bpm:120, playing:true };
  expect(() => studio.sendRender(session, request)).toThrow('unavailable');
  expect(retireRequests).not.toHaveBeenCalled();
  expect(stopDevice).not.toHaveBeenCalled();
});
