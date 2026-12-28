import { afterEach, expect, it, vi } from 'vitest';
import { DeviceHost } from '../src/index.ts';
import type { DeviceRoute } from '../src/device-handle.ts';
import { recoverRoutes, restoreRoute } from '../src/sink-reconnect.ts';

const render = { type:'render', t0:12, frames:1, events:[], bpm:130, playing:true };
function route(channelId: string): DeviceRoute {
  const identity = { protocol:'flow', projection:'iframe', hash:'a'.repeat(64) } as const;
  return { channelId, windowId:channelId, identity, presentation:{ ...identity, start:vi.fn(), dispose:vi.fn() },
    queuedRenders:0, configuration:1, ready:{ type:'ready' }, reconnecting:false, disposed:false, buffer:[] };
}

// Keep the real admission and settlement methods. Inject a synchronous sink
// so both duplicate requests can be tested independently of thread timing.
function fixture() {
  vi.useFakeTimers();
  const source = route('first'), other = route('second');
  const worker = { postMessage:vi.fn() };
  const host: DeviceHost = Object.assign(Object.create(DeviceHost.prototype), {
    worker, routes:new Map([[source.channelId, source], [other.channelId, other]]),
    normal:new Map(), activeChannels:new Map(), retired:new Map(), inFlight:new Set(), remoteInterval:{},
    prune:vi.fn(), deliver:vi.fn(), sinkMonitor:{ start:vi.fn(), stopWhenIdle:vi.fn() },
  });
  const send = (target: DeviceRoute, value: unknown = render) => host['sendRoute'](target, value, false);
  const terminal = (t: 'block' | 'expired' | 'cancelled') => {
    const row = { channel:source.channelId, t0:render.t0 };
    if (t === 'block') host['receive']({ t, ...row, configuration:1,
      payload:{ type:'block', t0:render.t0, frames:1, pcm:new Float32Array(2) } });
    else host['receive']({ t, ...row });
  };
  function recover() {
    const dispose = vi.fn(), reopen = vi.fn();
    for (const item of [source, other]) {
      item.prepareReconnect = vi.fn();
      item.reconnectingCallback = vi.fn();
      item.reconnectedCallback = vi.fn();
    }
    // A surviving route can reopen synchronously before the failed one closes.
    recoverRoutes('lost', { routes:[other, source], normalKeys:host['normal'].keys(), finishWork:vi.fn(), dispose, reopen });
    return { dispose, reopen };
  }
  return { host, worker, source, other, send, terminal, recover };
}
afterEach(() => vi.useRealTimers());

it.each(['empty', 'release', 'drained'])('refuses ambiguous %s receipts even before callback installation', mode => {
  const { host, source, other, send, terminal, recover } = fixture();
  send(source);
  send(other);
  send(source, mode === 'empty' ? render : { ...render, events:[{ kind:'off', t:12, note:60 }] });
  expect(host['normal'].get('first:12')).toBe(2);
  terminal('block');
  expect(host['normal'].get('first:12')).toBe(1);
  if (mode === 'drained') terminal('block');
  const { dispose, reopen } = recover();
  expect(source.prepareReconnect).toHaveBeenCalledOnce();
  expect(source.reconnectingCallback).toHaveBeenCalledExactlyOnceWith('lost', mode === 'drained' ? [] : [12]);
  expect(restoreRoute(host['routes'], source.windowId, source.channelId, 'unexpected')).toBe(false);
  expect(source.reconnectedCallback).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledExactlyOnceWith(source, 'lost');
  expect(other.reconnectingCallback).toHaveBeenCalledExactlyOnceWith('lost', [12]);
  expect(reopen).toHaveBeenCalledExactlyOnceWith(other.channelId);
});

it.each(['block', 'expired', 'cancelled'] as const)('permits settled same-time reuse after %s', kind => {
  const { host, source, send, terminal, recover } = fixture();
  send(source);
  terminal(kind);
  expect(host['normal'].size).toBe(0);
  terminal('block'); // An unsolicited late notice with no owner has no credit.
  expect(host['deliver']).toHaveBeenCalledTimes(kind === 'block' ? 1 : 0);
  send(source);
  expect(host['normal'].get('first:12')).toBe(1);
  const { dispose } = recover();
  expect(dispose).not.toHaveBeenCalled();
  expect(source.reconnectingCallback).toHaveBeenCalledExactlyOnceWith('lost', [12]);
});

it('does not charge a second post or create a recovery collision if posting throws', () => {
  const { host, source, send, worker, recover } = fixture();
  send(source);
  worker.postMessage.mockImplementationOnce(() => { throw Error('closed'); });
  expect(() => send(source)).toThrow('closed');
  expect(source.queuedRenders).toBe(1);
  expect(host['normal'].get('first:12')).toBe(1);
  const { dispose } = recover();
  expect(dispose).not.toHaveBeenCalled();
  expect(source.reconnectingCallback).toHaveBeenCalledExactlyOnceWith('lost', [12]);
});
