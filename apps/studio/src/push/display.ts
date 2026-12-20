import { ENCODER_COLORS } from '../ui/keys.ts';
import { CC, pushNames, type ColorModel, type PushColor, type PushFrame } from './protocol.ts';

const WIDTH = 960, HEIGHT = 160, STRIDE = 2048;

export const pushColors: Record<PushColor, string> = {
  off: '#22222A', dim: '#51515F', white: '#F4F4F4', red: '#FF4256', orange: '#FF6B1A',
  amber: '#FFA31F', yellow: '#FFD21F', green: '#1FD18A', cyan: '#19D3E6',
  blue: '#3D7BFF', purple: '#B57BFF', pink: '#FF3DA8',
};

function short(text: string): string {
  const chars = Array.from(text);
  return chars.length <= 11 ? text : chars.slice(0, 10).join('') + '…';
}

const lanes = Array.from({ length: 8 }, (_, i) => i);

function displayKey(frame: PushFrame): string {
  return JSON.stringify([
    frame.lines[0], frame.encoderLabels, frame.encoderValues, frame.encoderPositions, frame.trackNames,
    frame.buttons[CC.play], frame.buttons[CC.record],
    lanes.map(i => [frame.buttons[CC.track + i], frame.buttons[CC.upper + i], frame.buttonLabels[CC.upper + i]]),
  ]);
}

/** Draw once for both the panel and USB. Rendering text directly into two different
 * canvases can produce different glyphs when only one inherits document styles. */
export class PushScreen {
  private canvas?: HTMLCanvasElement;
  private key = '';
  /** Goes up each time the picture changes. */
  revision = 0;

  render(frame: PushFrame): HTMLCanvasElement {
    const key = displayKey(frame);
    this.canvas ??= document.createElement('canvas');
    if (this.key !== key) {
      drawPushDisplay(this.canvas, frame);
      this.key = key;
      this.revision++;
    }
    return this.canvas;
  }
}

function drawPushDisplay(canvas: HTMLCanvasElement, frame: PushFrame): void {
  if (canvas.width !== WIDTH) canvas.width = WIDTH;
  if (canvas.height !== HEIGHT) canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Push display needs a 2D canvas');
  ctx.fillStyle = '#0A0A0C';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  // Sit the action names directly under their hardware buttons. In the preset
  // browser those names already appear as values, leaving more space for them.
  const actions = lanes.some(i => {
    const name = frame.buttonLabels[CC.upper + i];
    return name && name !== frame.encoderValues[i];
  });
  const statusY = actions ? 110 : 17;
  ctx.fillStyle = '#16161B';
  ctx.fillRect(0, statusY - 14, WIDTH, 28);
  ctx.fillStyle = pushColors[frame.buttons[CC.record] === 'red' ? 'red' : frame.buttons[CC.play] === 'green' ? 'green' : 'dim'];
  ctx.fillRect(10, statusY - 7, 14, 14);
  ctx.fillStyle = pushColors.white;
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.fillText(frame.lines[0] ?? '', 36, statusY + 1, WIDTH - 44);

  ctx.textAlign = 'center';
  for (const i of lanes) {
    const x = i * 120;
    const position = frame.encoderPositions[i];
    const accent = ENCODER_COLORS[i % 4]!;
    const action = frame.buttonLabels[CC.upper + i];
    if (actions && action) {
      const color = frame.buttons[CC.upper + i] ?? 'off';
      ctx.fillStyle = color === 'white' ? pushColors.white : '#16161B';
      ctx.fillRect(x + 1, 0, 118, 28);
      ctx.fillStyle = pushColors[color];
      ctx.fillRect(x + 1, 0, 118, 3);
      ctx.fillStyle = color === 'white' ? '#0A0A0C' : pushColors.white;
      ctx.font = '700 17px "Space Grotesk", sans-serif';
      ctx.fillText(short(action), x + 60, 16, 106);
    }
    ctx.fillStyle = '#22222A';
    if (i > 0) ctx.fillRect(x - 1, 35, 2, actions ? 56 : 78);
    ctx.fillStyle = '#B4B4BE';
    ctx.font = '700 17px "Space Grotesk", sans-serif';
    ctx.fillText(short(frame.encoderLabels[i] ?? ''), x + 60, actions ? 43 : 54, 106);
    ctx.fillStyle = pushColors.white;
    ctx.font = '700 23px "JetBrains Mono", monospace';
    ctx.fillText(short(frame.encoderValues[i] ?? ''), x + 60, actions ? 68 : 82, 106);
    if (position != null) {
      const y = actions ? 85 : 104;
      ctx.fillStyle = '#2A2A32';
      ctx.fillRect(x + 10, y, 100, 6);
      ctx.fillStyle = accent;
      ctx.fillRect(x + 10, y, Math.round(100 * Math.min(1, Math.max(0, position))), 6);
    }
    const color = frame.buttons[CC.track + i] ?? 'off';
    ctx.fillStyle = pushColors[color];
    ctx.fillRect(x + 1, 126, 118, 34);
    ctx.fillStyle = color === 'off' || color === 'dim' ? pushColors.white : '#0A0A0C';
    ctx.font = '700 19px "Space Grotesk", sans-serif';
    ctx.fillText(short(frame.trackNames[i] ?? ''), x + 60, 144, 106);
  }
}

/** Push 2 §3.2. BGR565, little-endian, with the XOR mask applied to padding too. */
export function encodePushPixels(rgba: Uint8ClampedArray): Uint8Array<ArrayBuffer> {
  if (rgba.length !== WIDTH * HEIGHT * 4) throw new RangeError('Expected 960 × 160 RGBA pixels');
  const bytes = new Uint8Array(STRIDE * HEIGHT);
  const pixels = new DataView(bytes.buffer);
  let src = 0, dst = 0;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < STRIDE / 2; x++) {
      let pixel = 0;
      if (x < WIDTH) {
        pixel = (rgba[src]! >> 3) | ((rgba[src + 1]! & 0xfc) << 3) | ((rgba[src + 2]! & 0xf8) << 8);
        src += 4;
      }
      pixels.setUint16(dst, pixel ^ (x % 2 ? 0xffe7 : 0xf3e7), true);
      dst += 2;
    }
  }
  return bytes;
}

// WebUSB is optional and not in lib.dom. Only the display interface is claimed.
// Leave all OS MIDI and audio interfaces alone.
const displayProducts = { push2: 0x1967, push3: 0x1969 };
interface DisplayDevice {
  vendorId: number;
  productId: number;
  opened: boolean;
  configuration: unknown;
  open(): Promise<void>;
  selectConfiguration(id: number): Promise<void>;
  claimInterface(id: number): Promise<void>;
  transferOut(endpoint: number, bytes: Uint8Array<ArrayBuffer>): Promise<{ status: string; bytesWritten: number }>;
  releaseInterface(id: number): Promise<void>;
  close(): Promise<void>;
}
interface WebUSB {
  requestDevice(options: { filters: { vendorId: number; productId: number }[] }): Promise<DisplayDevice>;
}
function webUSB(): WebUSB | undefined {
  return typeof navigator !== 'undefined' ? (navigator as Navigator & { usb?: WebUSB }).usb : undefined;
}
export function supportsPushDisplay(): boolean { return typeof webUSB()?.requestDevice === 'function'; }

export interface PushDisplay {
  update(frame: PushFrame): void;
  close(): Promise<void>;
}

// The only valid frame prefix and 20 complete groups of 32 USB packets each.
// Never issue another transfer after a partial write or a stalled endpoint.
const header = new Uint8Array([0xff, 0xcc, 0xaa, 0x88, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const chunk = 16 * 1024;
const usbTimeout = 1000;
async function sendFrame(device: DisplayDevice, data: Uint8Array<ArrayBuffer>, stopped: () => boolean): Promise<void> {
  async function write(bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    const result = await device.transferOut(1, bytes);
    if (result.status !== 'ok' || result.bytesWritten !== bytes.byteLength) {
      throw new Error('Incomplete transfer to the Push display');
    }
  }
  await write(header);
  for (let i = 0; i < data.length && !stopped(); i += chunk) await write(data.subarray(i, i + chunk));
}

/** Unplugged devices can reject or leave a cleanup operation pending indefinitely. */
async function cleanup(operation: Promise<void>): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([operation, new Promise<void>(resolve => { timeout = setTimeout(resolve, usbTimeout); })]);
  } catch { /* Device already gone. */ }
  finally { clearTimeout(timeout); }
}

/** Call from a user gesture. Unplugging or a failed transfer stops only this display. */
export async function requestPushDisplay(onError: (error: Error) => void, screen = new PushScreen(), model: ColorModel = 'push2'): Promise<PushDisplay> {
  const usb = webUSB();
  if (!usb) throw new Error('WebUSB is unavailable in this browser');
  const filter = { vendorId: 0x2982, productId: displayProducts[model] };
  const device = await usb.requestDevice({ filters: [filter] });
  if (device.vendorId !== filter.vendorId || device.productId !== filter.productId) throw new Error('Expected an Ableton ' + pushNames[model]);
  if (device.opened) throw new Error('The ' + pushNames[model] + ' display is already in use');
  await device.open();
  try {
    if (!device.configuration) await device.selectConfiguration(1);
    await device.claimInterface(0);
  } catch (error) {
    await cleanup(device.close());
    throw error;
  }

  let pending: PushFrame | undefined;
  let signature = '';
  let pixels: Uint8Array<ArrayBuffer> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let closing: Promise<void> | undefined;
  let lastSent = 0;

  function update(frame: PushFrame): void {
    if (closing) return;
    const next = displayKey(frame);
    if (signature === next) return;
    signature = next;
    pending = frame;
  }

  // Keep just the most recent frame. Repeat static frames once a second since
  // Both displays go dark after two seconds, even with no UI changes.
  async function flush(): Promise<void> {
    if (pending) {
      const canvas = screen.render(pending);
      const rgba = canvas.getContext('2d')!.getImageData(0, 0, WIDTH, HEIGHT).data;
      pixels = encodePushPixels(rgba);
      pending = undefined;
    }
    if (pixels) await sendFrame(device, pixels, () => !!closing);
    lastSent = performance.now();
  }

  function fail(error: unknown): void {
    if (closing) return;
    void close();
    onError(error instanceof Error ? error : new Error(String(error)));
  }

  const timer = setInterval(() => {
    if (watchdog !== undefined || (!pending && (!pixels || performance.now() - lastSent < 1000))) return;
    watchdog = setTimeout(() => fail(new Error(pushNames[model] + ' display transfer timed out')), usbTimeout);
    void flush().catch(fail).finally(() => {
      clearTimeout(watchdog);
      watchdog = undefined;
    });
  }, 50);

  function close(): Promise<void> {
    return closing ??= (async () => {
      clearInterval(timer);
      clearTimeout(watchdog);
      // WebUSB close() aborts active transfers and releases the interface itself.
      // Never wait for a hung write or let its delayed completion start another chunk.
      if (watchdog === undefined) await cleanup(device.releaseInterface(0));
      await cleanup(device.close());
    })();
  }
  return { update, close };
}
