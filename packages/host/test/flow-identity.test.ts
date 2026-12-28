import './device-binding.ts';
import { FlowPeer, hash, render, until } from './flow-peer.ts';
import { expect, it, vi } from 'vitest';
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { DeviceHost } from '../src/index.ts';

it.each(['duplicate', ''])('isolates two processors of a publication whose d-tag is %j', async dTag => {
  const host = new DeviceHost(document.createElement('main'));
  const first = new FlowPeer(), second = new FlowPeer();
  try {
    const a = await first.mountReady(host, { dTag }), b = await second.mountReady(host, { dTag });
    const outputA = vi.fn(), outputB = vi.fn(), closedA = vi.fn(), closedB = vi.fn();
    a.onMessage(outputA);
    b.onMessage(outputB);
    a.onClosed(closedA);
    b.onClosed(closedB);
    for (const handle of [a, b]) {
      expect(handle).toMatchObject({ instanceId: 'instance', protocol: 'flow', hash, dTag });
      handle.send(render);
    }
    await Promise.all([first.expectWork(1), second.expectWork(1)]);
    const left = first.work[0]!, right = second.work[0]!;
    expect(left.id).toBe(right.id);
    expect(left.generation).not.toBe(right.generation);
    expect(left.meta).toEqual(right.meta);
    expect(first.messages[0]?.meta).not.toHaveProperty('dTag');
    expect(second.messages[0]?.meta).not.toHaveProperty('dTag');

    // The same ordinal on another port must not spend either reservation.
    second.reply(0, 0.875, { generation: left.generation });
    const barrier = { type: 'state', id: 'check', state: 1 };
    second.signal(barrier);
    await until(() => expect(outputB).toHaveBeenCalledExactlyOnceWith(barrier));
    expect(outputA).not.toHaveBeenCalled();
    for (const route of host['routes'].values()) {
      expect(host['local']['streams'].get(route.channelId)?.inUse).toBe(1);
    }
    expect(host['routes'].size).toBe(2);

    first.reply(0, 0.125);
    first.reply(0, 0.75);
    first.signal(barrier);
    await until(() => expect(outputA).toHaveBeenLastCalledWith(barrier));
    expect(outputA.mock.calls).toEqual([
      [{ type: 'block', t0: render.t0, frames: 1, ms: 0.1, pcm: Float32Array.of(0.125, 0.125) }],
      [barrier],
    ]);
    vi.mocked(mountIframe).mock.calls[0]![0].onRevoked('frame revoked');
    expect(closedA).toHaveBeenCalledExactlyOnceWith('frame revoked');
    expect(() => a.send(render)).toThrow('closed');
    expect(host['routes'].size).toBe(1);
    second.reply(0, -0.5);
    await until(() => expect(outputB).toHaveBeenCalledTimes(2));
    expect(outputB).toHaveBeenLastCalledWith({
      type: 'block', t0: render.t0, frames: 1, ms: 0.1, pcm: Float32Array.of(-0.5, -0.5),
    });
    const request = { type: 'capture', id: 'key' };
    b.send(request);
    await until(() => expect(second.controls.at(-1)?.meta).toEqual(request));
    expect(closedB).not.toHaveBeenCalled();
  } finally { host.dispose(); }
});
