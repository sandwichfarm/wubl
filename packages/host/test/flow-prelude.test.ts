import type { ChannelHandle } from '@napplet/core';
import { WUBL_FLOW } from '@wubl/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import { guestPrelude } from './guest-prelude.ts';

interface DeviceFlow {
  signal(value: Float32Array, options: { transfer: ArrayBuffer[] }): boolean;
}
interface Guest {
  flow: { onOpened(listener: (handle: DeviceFlow) => void): void };
  inc: { channel: { onOpened(listener: (handle: ChannelHandle) => void): void } };
  shell?: { supports(domain: string): boolean };
}

const ports: MessagePort[] = [];
afterEach(() => {
  for (const port of ports.splice(0)) port.close();
});

// Run the actual patched package so a prelude refresh exercises both guest APIs.
function loadPrelude(domains = ['flow']) {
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
  const script = guestPrelude(domains);
  const body = script.match(/<script[^>]*>([\s\S]*)<\/script>/)?.[1];
  if (!body) throw new Error('Missing device prelude');
  new Function('window', body)(guest);
  const [port] = ports;
  const deliver = (data: object) => port.dispatchEvent(new MessageEvent('message', { data }));
  const drain = () => { while (tasks.length) tasks.shift()?.(); };
  return { guest, api: guest.napplet, port, deliver, drain };
}

it('keeps the inbound listener discoverable without adding an INC grant', () => {
  const { api, guest } = loadPrelude(['flow', 'shell']);
  expect(api.shell?.supports('flow')).toBe(true);
  expect(api.shell?.supports('inc')).toBe(false);
  expect(Object.keys(api)).toEqual(['flow', 'shell']);
  expect(Object.getOwnPropertyNames(api.inc)).toEqual(['channel']);
  expect(Object.getOwnPropertyNames(api.inc.channel)).toEqual(['onOpened']);
  expect(Reflect.set(api, 'inc', {})).toBe(false);
  expect(Reflect.defineProperty(api, 'inc', { value: {} })).toBe(false);
  expect(Reflect.deleteProperty(api, 'inc')).toBe(false);
  Reflect.set(guest, 'napplet', { inc: {} });
  expect(guest.napplet.inc).toBe(api.inc);
});

it('omits the compatibility listener without FLOW', () => {
  const { api } = loadPrelude(['shell']);
  expect('inc' in api).toBe(false);
  expect(api.shell?.supports('inc')).toBe(false);
});

it.each([['messageerror', 'failed'], ['close', 'revoked']])(
  'keeps the legacy listener and transferred data safe on %s',
  (loss, reason) => {
    const { api, port, deliver, drain } = loadPrelude();
    const flows: DeviceFlow[] = [];
    const opened: string[] = [];
    const closed = vi.fn();
    const received = vi.fn();
    api.flow.onOpened((handle) => flows.push(handle));
    if ('inc' in api && Object.hasOwn(api, 'inc')) api.inc.channel.onOpened((channel) => {
      opened.push(channel.id);
      channel.on(received);
      channel.onClosed(closed);
    });
    expect(Object.keys(api)).toEqual(['flow']);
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
