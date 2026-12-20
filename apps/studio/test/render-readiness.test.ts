import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyProject } from '@wubl/engine';
import { Studio } from '../src/audio/studio.ts';

function mountingDevice({ bypass = false, instrument = false } = {}) {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('AudioContext', class {});
  const project = emptyProject();
  const ref = { id: 'loading', kind: instrument ? 'drums' : 'fx-delay', params: {}, bypass };
  const track = { ...project.tracks[0]!, ...(instrument ? { instrument: ref } : { effects: [ref] }) };
  const studio = new Studio({
    ...project, tracks: [track],
  }, {} as HTMLElement);
  const send = vi.fn();
  studio.devices.set(ref.id, {
    info: { instanceId: ref.id, kind: ref.kind, track: 0, slot: instrument ? 0 : 1, status: 'loading', hello: null },
    handle: { instanceId: ref.id, frame: {} as HTMLIFrameElement, hash: '', send, onMessage() {}, onClosed() {}, close() {} },
    encoding: 'f32', ready: false, outstanding: 0, lastReply: 0, blocks: 0, lastBlockAt: 0,
    sent: new Set(), msAvg: 0, msPeak: 0, slowSince: null,
  });
  return { studio, send, device: studio.devices.get(ref.id)! };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('device startup during a render', () => {
  it('does not stop playback or start rendering after a cancelled recovery', async () => {
    const { studio, device } = mountingDevice();
    device.info.status = 'stopped';
    const stop = vi.spyOn(studio.scheduler, 'stop');
    const abort = new AbortController();
    vi.spyOn(studio, 'recover').mockImplementationOnce(async () => {
      abort.abort();
      return [];
    });
    const file = studio.exportWav({ endTick: 960 }, 0, undefined, { signal: abort.signal });
    await expect(file).rejects.toMatchObject({ name: 'AbortError' });
    expect(studio.exporting).toBe(false);
    expect(stop).not.toHaveBeenCalled();
  });

  it('does not wait for a bypassed effect to introduce itself', async () => {
    const { studio, send } = mountingDevice({ bypass: true });
    const done = vi.fn();
    void studio.freshDevices(4000, new Set([0])).then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives an active effect the full budget without sending configure before hello', async () => {
    const { studio, send } = mountingDevice();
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
    const { studio } = mountingDevice();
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

  it('keeps a late instrument out of the entire export when exporting without it', async () => {
    const { studio, device, send } = mountingDevice({ instrument: true });
    const missing = vi.fn();
    const exportFile = studio.exportWav({ endTick: 960 }, 0, () => {
      device.ready = true;
      device.info.status = 'streaming';
    }, { allowMissing: ['loading'], onMissing: missing });
    await vi.advanceTimersByTimeAsync(4000);
    await exportFile;
    expect(missing).toHaveBeenCalledWith([expect.objectContaining({ id: 'loading' })]);
    expect(send.mock.calls.filter(([m]) => m.type === 'render')).toHaveLength(0);
    expect(device.ready).toBe(true);
  });

  it('only omits the module the musician agreed to export without', async () => {
    const { studio } = mountingDevice({ instrument: true });
    vi.spyOn(studio, 'freshDevices').mockResolvedValue();
    const file = studio.exportWav({ endTick: 960 }, 0, undefined, { allowMissing: ['another-module'] });
    await expect(file).rejects.toMatchObject({
      diagnostic: { error: 'module_not_ready', module: { id: 'loading' } },
    });
  });

  it('reserves the renderer during recovery and releases it even if recovery fails', async () => {
    const { studio, device } = mountingDevice({ instrument: true });
    device.info.status = 'stopped';
    const recover = vi.spyOn(studio, 'recover').mockRejectedValue(new Error('recover failed'));
    const first = studio.exportWav({ endTick: 960 }, 0);
    const second = studio.exportWav({ endTick: 960 }, 0);
    await expect(first).rejects.toThrow('recover failed');
    await expect(second).rejects.toThrow('live modules are rendering');
    expect(recover).toHaveBeenCalledOnce();
    await expect(studio.exportWav({ endTick: 960 }, 0)).rejects.toThrow('recover failed');
  });

  it('does not export another song under the original filename when recovery yields', async () => {
    const { studio, device } = mountingDevice({ instrument: true });
    device.info.status = 'stopped';
    vi.spyOn(studio, 'recover').mockImplementation(async () => {
      studio.setProject(emptyProject('Another song'));
      return [];
    });
    await expect(studio.exportWav({ endTick: 960 }, 0)).rejects.toThrow(/project changed/);
    expect(studio.exporting).toBe(false);
  });
});

// Use a synchronous constant source to isolate the renderer's final block
// accounting from the asynchronous device protocol.
function renderingInstrument() {
  const { studio, device, send } = mountingDevice({ instrument: true });
  device.ready = true;
  device.info.status = 'streaming';
  vi.spyOn(studio, 'freshDevices').mockResolvedValue();
  send.mockImplementation((m) => {
    if (m.type === 'render') studio['onBlock'](device, { ...m, pcm: new Float32Array(2 * m.frames).fill(0.1) });
  });
  return studio;
}

describe('offline audio delivery', () => {
  it.each([false, true])('keeps variant audio out of the live song across edits (cancel: %s)', async cancel => {
    const studio = renderingInstrument();
    const live = studio.project;
    const variant = { ...live, name: 'variant', bpm: 90, masterVolume: -24 };
    const edited = { ...live, name: 'my edit', masterVolume: -3 };
    const job = studio.renderBuffers({ endTick: 960 }, 0, [{ only: null }], progress => {
      if (progress !== 0) return;
      expect(studio.project).toBe(variant);
      expect(studio.scheduler.project).toBe(live);
      studio.setProject(edited);
      expect(studio.project).toBe(variant);
      if (cancel) expect(studio.cancelRender()).toBe(true);
    }, { project: variant });
    if (cancel) await expect(job).rejects.toMatchObject({ diagnostic: { error: 'cancelled' } });
    else expect((await job).bodyFrames).toBe(32000);
    expect(studio.project).toBe(edited);
    expect(studio.scheduler.project).toBe(edited);
  });

  it('rejects a completely missing block even if a reply arrives at an invalid frame', async () => {
    const studio = renderingInstrument();
    const render = studio.exportWav({ endTick: 960 }, 0, (progress) => {
      if (progress !== 0) return;
      const receive = studio['exportSink']!;
      studio['exportSink'] = (ring, frame, pcm, raw) => {
        studio['exportSink'] = receive;
        receive(ring, frame + 1, pcm, raw);
      };
    });
    await expect(render).rejects.toMatchObject({ diagnostic: { error: 'render_incomplete' } });
  });

  it('does not mix a completed block twice or accept an unexpected ring', async () => {
    const studio = renderingInstrument();
    const reference = await studio.exportWav({ endTick: 960 }, 0);
    const result = await studio.exportWav({ endTick: 960 }, 0, (progress) => {
      if (progress !== 0) return;
      const receive = studio['exportSink']!;
      studio['exportSink'] = (ring, frame, pcm, raw) => {
        receive(ring + 1, frame, pcm, raw);
        receive(ring, frame, pcm, raw);
        receive(ring, frame, pcm, raw);
      };
    });
    expect(Buffer.compare(Buffer.from(await result.arrayBuffer()), Buffer.from(await reference.arrayBuffer()))).toBe(0);
  });
});
