import { afterEach, expect, it, vi } from 'vitest';
import { WUBL_FLOW, type FlowApi, type FlowHandle, type LegacyDeviceApi } from '@wubl/sdk';
import type { OpenGuest } from '../src/guest.ts';

async function boot() {
  vi.resetModules();
  vi.stubGlobal('napplet', undefined);
  vi.stubGlobal('__wublOpen', undefined);
  await import('../src/guest.ts');
  const { napplet, __wublOpen } = globalThis as typeof globalThis & {
    napplet: { flow: FlowApi; inc: LegacyDeviceApi };
    __wublOpen: OpenGuest;
  };
  const flowId = 'device';
  const sent: Parameters<Parameters<OpenGuest>[1]>[0][] = [];
  const violations: string[] = [];
  function open() {
    return __wublOpen({ ...WUBL_FLOW, type: 'flow.opened', flowId }, packet => {
      sent.push(structuredClone(packet));
      return true;
    }, detail => violations.push(detail));
  }
  return { napplet, flowId, open, sent, violations };
}

afterEach(() => vi.unstubAllGlobals());

it('opens for a late device, routes pull failures, and stops delivery after close', async () => {
  const { napplet: { flow }, open, flowId, sent } = await boot();
  const receive = open();
  const handles: FlowHandle[] = [];
  const unsubscribe = flow.onOpened(handle => handles.push(handle));
  const handle = handles[0]!;
  unsubscribe();
  const signals: unknown[] = [];
  const off = handle.onSignal(value => signals.push(value));
  receive({ type: 'flow.signal', flowId: 'other', payload: 0 });
  receive({ type: 'flow.signal', flowId, payload: 1 });
  off();
  receive({ type: 'flow.signal', flowId, payload: 2 });
  const stopPulls = handle.onPull(({ id }) => handle.fail(id, 'missing patch'));
  const cancelled: string[] = [];
  const stopCancellations = handle.onCancel(({ pullId }) => cancelled.push(pullId));
  receive({ type: 'flow.pull', flowId, id: 'one', start: 0, length: 1, payload: null });
  const closed: string[] = [];
  handle.onClosed(reason => {
    stopPulls();
    stopCancellations();
    closed.push(reason);
  });
  expect(handle.close()).toBe(true);
  expect(handle.close()).toBe(false);
  handle.onClosed(reason => closed.push(reason));
  receive({ type: 'flow.pull', flowId, id: 'two', start: 1, length: 1, payload: null });
  expect(handle.signal({ type: 'ready' })).toBe(false);
  expect(handle.fail('two', 'late')).toBe(false);
  expect(handle.reply('two', null)).toBe(false);
  expect(signals).toEqual([1]);
  expect(cancelled).toEqual([]);
  expect(closed).toEqual(['closed', 'closed']);
  expect(sent).toEqual([
    { type: 'flow.pull.result', flowId, id: 'one', error: 'missing patch' },
    { type: 'flow.close', flowId },
  ]);
});

it('adapts a legacy device entirely inside the guest, including synchronous duplicate detection', async () => {
  const { napplet, open, flowId, sent, violations } = await boot();
  expect(Object.keys(napplet)).toEqual(['flow']);
  expect(Reflect.set(napplet, 'inc', {})).toBe(false);
  expect(Reflect.deleteProperty(napplet, 'inc')).toBe(false);
  const detected = 'inc' in napplet && Object.hasOwn(napplet, 'inc');
  if (detected) napplet.inc.channel.onOpened(channel => {
    channel.on(() => {
      const block = { type: 'block', t0: 0, frames: 1, pcm: Float32Array.of(0.25, -0.5) };
      channel.emit(block);
      channel.emit(block);
      block.pcm.fill(0);
    });
    channel.emit({ type: 'hello', protocol: '0.3.0', name: 'sine' });
  });
  const receive = open();
  const payload = { type: 'render', t0: 0, frames: 1, events: [], bpm: 120, playing: true };
  receive({ type: 'flow.pull', flowId, id: 'r', start: 0, length: 1, payload });
  expect(sent).toEqual([
    { type: 'flow.signal', flowId, payload: { type: 'hello', protocol: '0.3.0', name: 'sine', transport: 'legacy' } },
    { type: 'flow.pull.result', flowId, id: 'r', payload: { type: 'block', t0: 0, frames: 1, pcm: Float32Array.of(0.25, -0.5) } },
  ]);
  expect(violations).toHaveLength(1);
  expect(violations[0]).toMatch(/duplicate/i);
});
