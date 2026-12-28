import { expect, it, vi } from 'vitest';
import { FlowPeer, configure, hello, render, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';

const ready = { type: 'ready' };
const effect = { ...hello, role: 'effect', samples: true };
const marker = { type: 'param', id: 'volume', value: 0.25 };

it.each(['main', 'sink', 'combined'] as const)('waits for the newest submitted configure before %s ownership', async mode => {
  const host = start(mode);
  const peer = new FlowPeer({ ready: effect, reviewed: true });
  const handle = await peer.mount(host);
  const messages = vi.fn();
  handle.onMessage(messages);
  await until(() => expect(messages).toHaveBeenCalledExactlyOnceWith(effect));
  messages.mockClear();
  const input = Float32Array.of(0.5, 0.3);
  const send = () => handle.send({ ...render, input }, true);
  expect(send).toThrow('not ready');
  handle.send(configure);
  handle.send({ type: 'sample.load', id: 'one', frames: 1, pcm: new Float32Array(2) });
  handle.send(configure);
  await until(() => expect(peer.controls).toHaveLength(2));
  expect(peer.controls[1]?.meta).toMatchObject({ type: 'sample.chunk', serial: 1 });
  peer.signal(ready);
  peer.signal(marker);
  await until(() => expect(messages).toHaveBeenCalledExactlyOnceWith(marker));
  expect(send).toThrow('not ready');
  peer.signal({ type: 'sample.ack', id: 'one', serial: 1, offset: 1 });
  await until(() => expect(peer.controls[2]?.meta).toEqual(configure));
  expect(send).toThrow('not ready');
  expect(input.byteLength).toBe(8);
  expect(peer.work).toHaveLength(0);
  peer.signal(ready);
  await until(() => expect(messages).toHaveBeenLastCalledWith(ready));
  expect(messages).toHaveBeenCalledTimes(2);
  send();
  expect(input.byteLength).toBe(0);
  await peer.expectWork(1);
  host.dispose();
});

it('does not restart the eight-second configuration deadline for another unanswered configure', async () => {
  const host = start('main');
  const peer = new FlowPeer();
  const handle = await peer.mount(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  handle.send(configure);
  vi.advanceTimersByTime(7999);
  expect(closed).not.toHaveBeenCalled();
  handle.send(configure);
  vi.advanceTimersByTime(1);
  expect(closed).toHaveBeenCalledExactlyOnceWith('missing processor ready');
  expect(() => handle.send(render)).toThrow('closed');
  host.dispose();
});

it('closes on an overdue ready even if the command arrives before its timer task', async () => {
  const host = start('main');
  const peer = new FlowPeer();
  const handle = await peer.mount(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  handle.send(configure);
  await until(() => expect(peer.controls).toHaveLength(1));
  vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 8100);
  peer.signal(ready);
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith('missing processor ready'));
  host.dispose();
});

it('closes a cancelled stream if the replacement configure cannot obtain signal credit', async () => {
  vi.spyOn(performance, 'now').mockReturnValue(performance.now());
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mountReady(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  handle.send(render);
  await peer.expectWork(1);
  // Ready returned the initial configure credit. Exhaust the fresh signal budget.
  for (let i = 0; i < 256; i++) handle.send({ type: 'state.get', id: 'value' });
  expect(() => handle.send(configure)).toThrow('signal refused');
  expect(closed).toHaveBeenCalledExactlyOnceWith('device signal refused');
  expect(() => handle.send(render)).toThrow('closed');
  expect(host['local']['streams'].size).toBe(0);
  host.dispose();
});
