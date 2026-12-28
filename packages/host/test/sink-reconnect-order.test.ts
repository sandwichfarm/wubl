import { FlowPeer, render, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';
import { expect, it, vi } from 'vitest';
import { recoverRoutes } from '../src/sink-reconnect.ts';

it.each(['throw', 'promise', 'notify'])('isolates a failed %s while recovering other processors', async mode => {
  const host = start('sink');
  const failed = await new FlowPeer({ reviewed: true }).mountReady(host);
  const survivor = new FlowPeer({ reviewed: true });
  const handle = await survivor.mountReady(host);
  const closed = vi.fn(), ready = vi.fn();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const order: string[] = [];
  let frozen = false;
  failed.onClosed(() => { order.push('closed'); });
  failed.onReconnected!(closed);
  failed.onReconnecting!(() => {
    order.push('refused');
    throw Error('notification refused');
  }, () => {
    order.push('preparing');
    frozen = !!host['handles'].get(handle)?.reconnecting;
    if (mode === 'throw') throw Error('preparation refused');
    if (mode === 'promise') return Promise.resolve();
  });
  const pending: number[] = [];
  handle.onReconnecting!((_reason, times) => {
    order.push('notified');
    pending.push(...times);
  }, () => { order.push('prepared'); });
  handle.onReconnected!(ready);
  handle.send(render);
  await survivor.expectWork(1);
  host['worker']!.dispatchEvent(new MessageEvent('messageerror'));
  expect(frozen).toBe(true);
  expect(order).toEqual(['preparing', 'prepared', ...(mode === 'notify' ? ['refused'] : []), 'notified', 'closed']);
  expect(pending).toEqual([render.t0]);
  expect(errors).toHaveBeenCalledOnce();
  await until(() => expect(ready).toHaveBeenCalledOnce());
  expect(closed).not.toHaveBeenCalled();
  handle.send(render);
  await survivor.expectWork(2);
  host.dispose();
});

it.each(['sink', 'combined'] as const)('prepares surviving processors before any reentrant close on %s', async mode => {
  const host = start(mode);
  const source = await new FlowPeer({ reviewed: true }).mountReady(host);
  const removed = await new FlowPeer({ reviewed: true }).mountReady(host);
  const receiver = await new FlowPeer({ reviewed: true }).mountReady(host);
  const restored = vi.fn(), order: string[] = [];
  source.onReconnecting!(() => {
    order.push('close');
    source.close();
    removed.close();
  }, () => { order.push('source'); });
  source.onReconnected!(vi.fn());
  removed.onReconnecting!(() => { order.push('stale'); }, () => { order.push('removed'); });
  removed.onReconnected!(vi.fn());
  receiver.onReconnecting!(() => { order.push('disconnect'); }, () => { order.push('receiver'); });
  receiver.onReconnected!(restored);
  host['worker']!.dispatchEvent(new MessageEvent('messageerror'));
  expect(order).toEqual(['source', 'removed', 'receiver', 'close', 'disconnect']);
  await until(() => expect(restored).toHaveBeenCalledOnce());
  expect(host['routes'].size).toBe(1);
  host.dispose();
});

it('skips a disposed route in the original snapshot', async () => {
  const host = start('sink');
  const handle = await new FlowPeer({ reviewed: true }).mountReady(host);
  const route = host['handles'].get(handle)!;
  const prepare = vi.fn(), reopen = vi.fn(), dispose = vi.fn();
  handle.onReconnecting!(vi.fn(), prepare);
  handle.onReconnected!(vi.fn());
  handle.close();
  recoverRoutes('lost', { routes: [route], normalKeys: [], finishWork: vi.fn(), reopen, dispose });
  expect(route.reconnecting).toBe(false);
  expect(prepare).not.toHaveBeenCalled();
  expect(reopen).not.toHaveBeenCalled();
  expect(dispose).not.toHaveBeenCalled();
  host.dispose();
});
