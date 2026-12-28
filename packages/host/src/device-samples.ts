import { SampleSender, WUBL_FLOW, type SampleLoad } from '@wubl/protocol';
import { record } from './device-payload.ts';

export type SampleRequest = { ticket: number; maxBytes: number } | { ticket: number; ack: unknown };
export type SampleChunk = { meta: unknown; data: Uint8Array };
type Queued = { ticket: number; load: SampleLoad; bytes: number };

const MAX_SAMPLE_BYTES = 256 * 1024 * 1024;

/** Keep the immutable sample on the page. Only its ticket enters the render
 * queue. The processor requests one chunk at a time once the ticket is due. */
export class DeviceSamples {
  private readonly queue: Queued[] = [];
  private sender?: SampleSender;
  private sequence = 0;
  private bytes = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly deliver: (chunk?: SampleChunk) => void, private readonly expired: () => void) {}

  get pending() { return this.queue.length > 0; }

  // The page can expire a stalled worker even before it reads the first ticket.
  private watch() {
    clearTimeout(this.timer);
    if (this.pending) this.timer = setTimeout(this.expired, 1500);
  }

  dispose() {
    clearTimeout(this.timer);
    this.queue.length = 0;
    this.bytes = 0;
    this.sender = undefined;
  }

  stage(value: unknown) {
    const { id, frames, pcm } = record(value) ?? {};
    if (typeof id !== 'string' || !id || id.length > 256 || typeof frames !== 'number'
      || !(pcm instanceof Float32Array) || pcm.length !== frames * 2 || !frames
      || !(pcm.buffer instanceof ArrayBuffer) || 'resizable' in pcm.buffer && pcm.buffer.resizable)
      throw new Error('invalid sample load');
    // Holding even a small view keeps the entire backing allocation alive.
    const bytes = pcm.buffer.byteLength;
    if (this.bytes + bytes > MAX_SAMPLE_BYTES || this.queue.length >= WUBL_FLOW.capacity)
      throw new Error('sample transfer refused');
    const ticket = ++this.sequence;
    this.queue.push({ ticket, load: { type: 'sample.load', id, frames, pcm }, bytes });
    this.bytes += bytes;
    if (this.queue.length === 1) this.watch();
    return { type: 'sample.load', ticket };
  }

  respond(request: SampleRequest) {
    const entry = this.queue[0];
    if (entry?.ticket !== request.ticket) throw new Error('unexpected sample request');
    this.watch();
    if ('maxBytes' in request) {
      this.sender ??= new SampleSender((meta, data) => {
        this.deliver({ meta, data });
        return true;
      }, request.maxBytes);
      this.sender.begin(entry.load);
      return;
    }
    const sender = this.sender;
    if (!sender?.accept(request.ack)) throw new Error('invalid sample acknowledgement');
    if (sender.pending) return;
    this.queue.shift();
    this.bytes -= entry.bytes;
    this.watch();
    this.deliver();
  }
}
