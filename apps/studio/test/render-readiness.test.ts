import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyProject } from '@wubl/engine';
import { Studio } from '../src/audio/studio.ts';

function mountingEffect(bypass = false) {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('AudioContext', class {});
  const project = emptyProject();
  const fx = { id: 'fx', kind: 'fx-delay', params: {}, bypass };
  const studio = new Studio({
    ...project, tracks: [{ ...project.tracks[0]!, effects: [fx] }],
  }, {} as HTMLElement);
  const send = vi.fn();
  studio.devices.set(fx.id, {
    info: { instanceId: fx.id, kind: fx.kind, track: 0, slot: 1, status: 'loading', hello: null },
    handle: { instanceId: fx.id, frame: {} as HTMLIFrameElement, hash: '', send, onMessage() {}, onClosed() {}, close() {} },
    encoding: 'f32', ready: false, outstanding: 0, lastReply: 0, blocks: 0, lastBlockAt: 0,
    sent: new Set(), msAvg: 0, msPeak: 0, slowSince: null,
  });
  return { studio, send };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('device startup during a render', () => {
  it('does not wait for a bypassed effect to introduce itself', async () => {
    const { studio, send } = mountingEffect(true);
    const done = vi.fn();
    void studio.freshDevices(4000, new Set([0])).then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives an active effect the full budget without sending configure before hello', async () => {
    const { studio, send } = mountingEffect();
    const done = vi.fn();
    void studio.freshDevices(4000, new Set([0])).then(done);
    await vi.advanceTimersByTimeAsync(3999);
    expect(done).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels a render waiting for hello without waiting for the timeout', async () => {
    const { studio } = mountingEffect();
    const render = studio.renderBuffers({ endTick: 960 }, 0, [{ only: null }]);
    const failed = vi.fn();
    void render.catch(failed);
    expect(studio.cancelRender()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(failed).toHaveBeenCalledOnce();
    expect(failed.mock.calls[0]![0]).toMatchObject({ diagnostic: { error: 'cancelled', stage: 'initialising' } });
    expect(studio.exporting).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
