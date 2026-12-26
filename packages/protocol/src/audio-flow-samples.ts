import type { SampleLoad } from './index.ts';
import { identifier, integer, record, requireAudio } from './audio-flow-fields.ts';
import { bytes, readPcm, stereo, STEREO_BYTES, writePcm } from './audio-flow-pcm.ts';
import { shellControl } from './audio-flow-signals.ts';

type Send = (meta: unknown, data?: Uint8Array) => boolean;
type SendChunk = (meta: unknown, data: Uint8Array) => boolean;
type Transfer = { load: SampleLoad; next: number; serial: number };

// Same per-instance reservation as the device core, including a partial upload.
const MAX_SAMPLE_FRAMES = 32 * 1024 * 1024;
const MAX_CHUNK_BYTES = 4 * 1024 * 1024;

/** The sender borrows the store's immutable sample until the final acknowledgement. */
export class SampleSender {
  private readonly send: SendChunk;
  private readonly chunkFrames: number;
  private serial = 0;
  private active?: Transfer;

  constructor(send: SendChunk, maxBytes: number) {
    requireAudio(integer(maxBytes, STEREO_BYTES, MAX_CHUNK_BYTES), 'sample chunk budget');
    this.send = send;
    this.chunkFrames = Math.floor(maxBytes / STEREO_BYTES);
  }

  get pending(): boolean {
    return !!this.active;
  }

  begin(message: unknown): void {
    requireAudio(!this.active && record(message) && message.type === 'sample.load', 'sample transfer');
    const { id, frames, pcm } = message;
    requireAudio(identifier(id) && integer(frames, 1, MAX_SAMPLE_FRAMES) && stereo(pcm, frames), 'sample load');
    this.chunk({ type: 'sample.load', id, frames, pcm }, 0, ++this.serial);
  }

  private chunk(load: SampleLoad, offset: number, serial: number): void {
    const { id, frames, pcm } = load;
    const next = Math.min(offset + this.chunkFrames, frames);
    const data = new Uint8Array((next - offset) * STEREO_BYTES);
    writePcm(new DataView(data.buffer), 0, pcm.subarray(offset * 2, next * 2));
    requireAudio(this.send({ type: 'sample.chunk', serial, id, frames, offset }, data), 'sample transmission');
    this.active = { load, next, serial };
  }

  /** Only the matching ACK returns one credit. An exception terminates the binding. */
  accept(meta: unknown, data?: Uint8Array): boolean {
    if (!record(meta) || meta.type !== 'sample.ack') return false;
    const pending = this.active;
    this.active = undefined;
    requireAudio(pending && !data?.byteLength && pending.load.id === meta.id
      && pending.next === meta.offset && pending.serial === meta.serial, 'sample acknowledgement');
    if (pending.next < pending.load.frames) this.chunk(pending.load, pending.next, pending.serial);
    return true;
  }
}

/** Reassemble one upload per guest. The DSP sees only a complete sample.load. */
export class ShellSignalReceiver {
  private readonly send: Send;
  private readonly sizes = new Map<string, number>();
  private frames = 0;
  private serial = 0;
  private active?: Transfer;

  constructor(send: Send) {
    this.send = send;
  }

  receive(meta: unknown, data?: Uint8Array): SampleLoad | ReturnType<typeof shellControl> | undefined {
    if (record(meta) && meta.type === 'sample.chunk') return this.chunk(meta, data);
    requireAudio(!this.active && !data?.byteLength, 'interleaved signal or extra bytes');
    const control = shellControl(meta);
    if (control.type === 'sample.drop') {
      this.frames -= this.sizes.get(control.id) ?? 0;
      this.sizes.delete(control.id);
    }
    return control;
  }

  private start(id: string, frames: number, serial: number): Transfer {
    requireAudio(serial === this.serial + 1 && !this.sizes.has(id), 'sample identity');
    requireAudio(this.frames + frames <= MAX_SAMPLE_FRAMES, 'sample capacity');
    const load: SampleLoad = { type: 'sample.load', id, frames, pcm: new Float32Array(frames * 2) };
    return { load, serial, next: 0 };
  }

  private chunk(meta: Record<string, unknown>, data?: Uint8Array): SampleLoad | undefined {
    const { id, frames, offset, serial } = meta;
    requireAudio(identifier(id) && integer(frames, 1, MAX_SAMPLE_FRAMES) && integer(serial, 1), 'sample header');
    requireAudio(integer(offset, 0, frames - 1) && offset === (this.active?.next ?? 0), 'sample offset');
    requireAudio(data && integer(data.byteLength, STEREO_BYTES, MAX_CHUNK_BYTES), 'sample chunk');
    const count = data.byteLength / STEREO_BYTES;
    requireAudio(integer(count, 1, frames - offset), 'sample chunk length');
    const view = bytes(data, data.byteLength);
    const { load, serial: expected } = this.active ?? this.start(id, frames, serial);
    requireAudio(load.id === id && load.frames === frames && serial === expected, 'sample sequence');
    const next = offset + count;
    requireAudio(readPcm(view, 0, load.pcm.subarray(offset * 2, next * 2)), 'sample value');
    requireAudio(this.send({ type: 'sample.ack', id, serial, offset: next }), 'sample receipt');
    if (next < frames) {
      this.active = { load, next, serial };
      return;
    }
    this.active = undefined;
    this.sizes.set(id, frames);
    this.frames += frames;
    this.serial = serial;
    return load;
  }
}
