import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodePushPixels, requestPushDisplay, supportsPushDisplay } from '../src/push/display.ts';
import { blankFrame } from '../src/push/protocol.ts';

const size = 960 * 160 * 4;

describe('Push 2 and 3 display encoding', () => {
  it('converts RGBA to little-endian BGR565, masks padding, and resumes at the left edge of each line', () => {
    const rgba = new Uint8ClampedArray(size);
    rgba.set([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
    rgba.set([255, 0, 0, 255], 960 * 4);
    rgba.set([0, 0, 255, 255], size - 4);
    const data = encodePushPixels(rgba);
    expect(data.byteLength).toBe(640 * 512);
    expect([...data.slice(0, 8)]).toEqual([0xf8, 0xf3, 0x07, 0xf8, 0xe7, 0x0b, 0x18, 0x00]);
    const filler = Array.from({ length: 32 }, () => [0xe7, 0xf3, 0xe7, 0xff]).flat();
    expect([...data.slice(1920, 2048)]).toEqual(filler);
    expect([...data.slice(2048, 2050)]).toEqual([0xf8, 0xf3]);
    expect([...data.slice(-130)]).toEqual([0xe7, 0x07, ...filler]);
    for (const n of [0, size - 1, size + 1]) expect(() => encodePushPixels(new Uint8ClampedArray(n))).toThrow(RangeError);
  });
});

function fixture() {
  vi.useFakeTimers();
  const device = {
    vendorId: 0x2982, productId: 0x1967, opened: false, configuration: null as object | null,
    open: vi.fn(async () => {}), selectConfiguration: vi.fn(async (_config: number) => {}),
    claimInterface: vi.fn(async (_id: number) => {}), releaseInterface: vi.fn(async (_id: number) => {}),
    close: vi.fn(async () => {}),
    transferOut: vi.fn(async (_ep: number, bytes: Uint8Array) => ({ status: 'ok', bytesWritten: bytes.length })),
  };
  const requestDevice = vi.fn(async () => device);
  const ctx = {
    fillRect: vi.fn(), fillText: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(size) })),
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  vi.stubGlobal('navigator', { usb: { requestDevice } });
  vi.stubGlobal('document', { createElement: () => canvas });
  return { requestDevice, device, ctx, canvas, error: vi.fn() };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Push 2 and 3 WebUSB transport', () => {
  it('only claims the paired generation, leaving Push 3 audio and MIDI interfaces alone', async () => {
    const { device, requestDevice, error } = fixture();
    await expect(requestPushDisplay(error, undefined, 'push3')).rejects.toThrow('Push 3');
    device.productId = 0x1969;
    await expect(requestPushDisplay(error, undefined, 'push2')).rejects.toThrow('Push 2');
    expect(device.open).not.toHaveBeenCalled();
    const display = await requestPushDisplay(error, undefined, 'push3');
    expect(requestDevice).toHaveBeenLastCalledWith({ filters: [{ vendorId: 0x2982, productId: 0x1969 }] });
    expect(device.claimInterface.mock.calls).toEqual([[0]]);
    display.update(blankFrame());
    await vi.advanceTimersByTimeAsync(50);
    expect(device.transferOut.mock.calls.map(([ep, bytes]) => [ep, bytes.length]))
      .toEqual([[1, 16], ...Array(20).fill([1, 16384])]);
    await display.close();
    expect(device.releaseInterface.mock.calls).toEqual([[0]]);
  });

  it('rejects absent WebUSB, a different device, busy hardware and a denied display interface', async () => {
    vi.stubGlobal('navigator', {});
    expect(supportsPushDisplay()).toBe(false);
    await expect(requestPushDisplay(vi.fn())).rejects.toThrow('WebUSB');
    const { device, error } = fixture();
    device.productId = 0x1968;
    await expect(requestPushDisplay(error)).rejects.toThrow('Expected');
    device.productId = 0x1967;
    device.opened = true;
    await expect(requestPushDisplay(error)).rejects.toThrow('already in use');
    expect(device.open).not.toHaveBeenCalled();
    device.opened = false;
    device.configuration = { configurationValue: 1 };
    device.claimInterface.mockRejectedValueOnce(new Error('denied'));
    await expect(requestPushDisplay(error)).rejects.toThrow('denied');
    expect(device.selectConfiguration).not.toHaveBeenCalled();
    expect(device.close).toHaveBeenCalledOnce();
    expect(device.transferOut).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sends only complete frames, coalesces rapid updates and keeps a static display lit', async () => {
    const { device, requestDevice, canvas, ctx, error } = fixture();
    expect(supportsPushDisplay()).toBe(true);
    const display = await requestPushDisplay(error);
    expect(requestDevice).toHaveBeenCalledWith({ filters: [{ vendorId: 0x2982, productId: 0x1967 }] });
    expect(device.selectConfiguration).toHaveBeenCalledWith(1);
    expect(device.claimInterface).toHaveBeenCalledWith(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(device.transferOut).not.toHaveBeenCalled();
    const frame = blankFrame();
    display.update(frame);
    const latest = structuredClone(frame);
    latest.lines[0] = 'SESSION';
    latest.encoderPositions[3] = 0.6;
    display.update(latest);
    await vi.advanceTimersByTimeAsync(50);
    expect(canvas).toMatchObject({ width: 960, height: 160 });
    expect(ctx.fillText.mock.calls[0]![0]).toBe('SESSION');
    expect(ctx.getImageData).toHaveBeenCalledOnce();
    const writes = device.transferOut.mock.calls;
    expect(writes).toHaveLength(21);
    expect([...writes[0]![1]]).toEqual([255, 204, 170, 136, ...Array(12).fill(0)]);
    expect(writes.every(([ep]) => ep === 1)).toBe(true);
    expect(writes.slice(1).every(([, b]) => b.length === 16384)).toBe(true);
    latest.pads[0] = 'green'; // pad-only changes use MIDI, not USB
    display.update(latest);
    await vi.advanceTimersByTimeAsync(950);
    expect(writes).toHaveLength(21);
    await vi.advanceTimersByTimeAsync(50);
    expect(writes).toHaveLength(42);
    expect(ctx.getImageData).toHaveBeenCalledOnce();
    latest.buttonLabels[102] = 'Volume';
    latest.buttons[102] = 'white';
    display.update(latest);
    await vi.advanceTimersByTimeAsync(50);
    expect(ctx.fillText.mock.calls.some(args => args[0] === 'Volume')).toBe(true);
    expect(writes).toHaveLength(63);
    await Promise.all([display.close(), display.close()]);
    display.update(frame);
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes).toHaveLength(63);
    expect(device.releaseInterface).toHaveBeenCalledWith(0);
    expect(device.close).toHaveBeenCalledOnce();
    expect(error).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never interleaves a queued frame with a slow frame', async () => {
    const { device, error } = fixture();
    let resume!: () => void;
    device.transferOut.mockImplementationOnce((_ep, data) => new Promise(resolve => {
      resume = () => resolve({ status: 'ok', bytesWritten: data.length });
    }));
    const display = await requestPushDisplay(error);
    display.update(blankFrame());
    await vi.advanceTimersByTimeAsync(50);
    display.update({ ...blankFrame(), lines: ['QUEUED'] });
    await vi.advanceTimersByTimeAsync(500);
    expect(device.transferOut).toHaveBeenCalledOnce();
    resume();
    await vi.advanceTimersByTimeAsync(50);
    expect(device.transferOut).toHaveBeenCalledTimes(42);
    expect(device.transferOut.mock.calls[21]![1]).toHaveLength(16);
    await display.close();
    expect(device.releaseInterface).toHaveBeenCalledOnce();
    expect(device.close).toHaveBeenCalledOnce();
    expect(error).not.toHaveBeenCalled();
  });

  it.each(['timeout', 'close', 'abort'])('cancels a hung frame on %s and ignores delayed completions', async kind => {
    const { device, error } = fixture();
    let complete!: () => void;
    device.transferOut.mockResolvedValueOnce({ status: 'ok', bytesWritten: 16 });
    device.transferOut.mockImplementationOnce((_ep, data) => new Promise((resolve, reject) => {
      complete = () => kind === 'abort' ? reject(new Error('aborted')) : resolve({ status: 'ok', bytesWritten: data.length });
    }));
    const display = await requestPushDisplay(error);
    display.update(blankFrame());
    await vi.advanceTimersByTimeAsync(50);
    display.update({ ...blankFrame(), lines: ['NEW FRAME'] });
    await vi.advanceTimersByTimeAsync(999);
    expect(device.transferOut).toHaveBeenCalledTimes(2);
    expect(device.close).not.toHaveBeenCalled();
    if (kind === 'timeout') {
      await vi.advanceTimersByTimeAsync(1);
      expect(error.mock.calls[0]![0].message).toMatch(/timed out/);
    }
    await display.close();
    expect(device.close).toHaveBeenCalledOnce();
    // WebUSB close() releases the interface and aborts the stalled transfer.
    expect(device.releaseInterface).not.toHaveBeenCalled();
    complete();
    await vi.advanceTimersByTimeAsync(3000);
    expect(device.transferOut).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledTimes(kind === 'timeout' ? 1 : 0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds shutdown even if the driver never settles release or close', async () => {
    const { device, error } = fixture();
    device.releaseInterface.mockReturnValueOnce(new Promise(() => {}));
    device.close.mockReturnValueOnce(new Promise(() => {}));
    const display = await requestPushDisplay(error);
    const closing = display.close();
    expect(display.close()).toBe(closing);
    await vi.advanceTimersByTimeAsync(2000);
    await closing;
    expect(device.releaseInterface).toHaveBeenCalledOnce();
    expect(device.close).toHaveBeenCalledOnce();
    expect(error).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['stall', 'short', 'unplug'])('stops the stream after a %s and reports once', async kind => {
    const { device, error } = fixture();
    device.transferOut.mockResolvedValueOnce({ status: 'ok', bytesWritten: 16 });
    if (kind === 'unplug') {
      device.transferOut.mockRejectedValueOnce(new Error('unplugged'));
      device.releaseInterface.mockRejectedValueOnce(new Error('gone'));
    } else {
      device.transferOut.mockResolvedValueOnce({ status: kind === 'stall' ? 'stall' : 'ok', bytesWritten: 512 });
    }
    const display = await requestPushDisplay(error);
    display.update(blankFrame());
    await vi.advanceTimersByTimeAsync(3000);
    expect(device.transferOut).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls[0]![0]).toBeInstanceOf(Error);
    expect(device.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
