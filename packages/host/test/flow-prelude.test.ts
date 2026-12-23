import { renderNappletNamespacePrelude } from '@kehto/shell';
import type { ChannelHandle } from '@napplet/core';
import { WUBL_FLOW } from '@wubl/protocol';
import { afterEach, expect, it, vi } from 'vitest';

interface DeviceFlow {
  signal(value: Float32Array, options: { transfer: ArrayBuffer[] }): boolean;
}
interface Guest {
  flow: { onOpened(listener: (handle: DeviceFlow) => void): void };
  inc: { channel: { onOpened(listener: (handle: ChannelHandle) => void): void } };
}

const ports: MessagePort[] = [];
afterEach(() => {
  for (const port of ports.splice(0)) port.close();
});

// Run the actual patched package so a prelude refresh exercises both guest APIs.
function loadPrelude() {
  const tasks: (() => void)[] = [];
  class Capture extends MessageChannel {
    constructor() {
      super();
      ports.push(this.port1, this.port2);
    }
  }
  const guest = {
    parent: { postMessage: vi.fn() }, MessageChannel: Capture,
    setTimeout: (callback: () => void) => tasks.push(callback),
    napplet: {} as Guest,
  };
  const script = renderNappletNamespacePrelude({ domains: ['flow'] });
  const body = script.match(/<script[^>]*>([\s\S]*)<\/script>/)?.[1];
  if (!body) throw new Error('Missing device prelude');
  new Function('window', body)(guest);
  const [port] = ports;
  const deliver = (data: object) => port.dispatchEvent(new MessageEvent('message', { data }));
  const drain = () => { while (tasks.length) tasks.shift()?.(); };
  return { api: guest.napplet, port, deliver, drain };
}

it.each([['messageerror', 'failed'], ['close', 'revoked']])(
  'keeps the legacy listener and transferred data safe on %s',
  (loss, reason) => {
    const { api, port, deliver, drain } = loadPrelude();
    const flows: DeviceFlow[] = [];
    const opened: string[] = [];
    const closed = vi.fn();
    const received = vi.fn();
    api.flow.onOpened((handle) => flows.push(handle));
    api.inc.channel.onOpened((channel) => {
      opened.push(channel.id);
      channel.on(received);
      channel.onClosed(closed);
    });
    expect(Object.keys(api)).toEqual(['flow']);
    expect('inc' in api).toBe(false);
    const open = { type: 'flow.opened', ...WUBL_FLOW };
    deliver({ ...open, flowId: 'live' });
    drain();
    expect(opened).toEqual(['live']);
    deliver({ type: 'flow.signal', flowId: 'live', payload: { type: 'state' } });
    deliver({ ...open, flowId: 'pending' });
    port.dispatchEvent(new MessageEvent(loss));
    const pcm = new Float32Array([0.75]);
    expect(flows[0].signal(pcm, { transfer: [pcm.buffer] })).toBe(false);
    expect(pcm.byteLength).toBe(4);
    expect(closed).not.toHaveBeenCalled();
    drain();
    expect(opened).toEqual(['live']);
    expect(received).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledExactlyOnceWith({ channelId: 'live', reason });
  },
);
