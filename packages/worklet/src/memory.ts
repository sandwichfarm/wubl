/** The import-free ABI in rust/worklet. All addresses are byte offsets. */
interface ABI extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  init(rate: number): number;
  area(id: number): number;
  process(now: number, frames: number): number;
  open(now: number, track: number, token: number, from: number): number;
  close(now: number, track: number, token: number, until: number): void;
  ordinary(now: number, track: number, at: number, frames: number): number;
  worker(now: number, track: number, at: number, token: number): number;
  gains(now: number, at: number, master: number, preserve: boolean): void;
  expect(now: number, at: number): void;
  quiet(until: number, reset: boolean): void;
  click(now: number, at: number, accent: boolean): void;
  tracks(n: number): void;
  listen(now: number): void;
  flush(): void;
}

export type Source = { module: WebAssembly.Module } | { bytes: ArrayBuffer };

const DEFAULT_QUANTUM = 128;
const CLOCK = 1;
const METERS = 2;
const LISTEN = 4;

/** The only ownership transfer out of linear memory is a requested listening
 * block. Clock and meter messages reuse host objects, cloned by postMessage. */
export class Memory {
  readonly core: ABI;
  readonly version: number;
  readonly block: number;
  readonly gains: Float32Array;
  readonly direct: Uint8Array;
  readonly mask: Uint8Array;
  readonly request: Float64Array;
  readonly samples: Float32Array;
  private readonly rings: number;
  private readonly fields: number;
  private readonly left: Float32Array;
  private readonly right: Float32Array;
  private readonly shortLeft: Float32Array;
  private readonly shortRight: Float32Array;
  private readonly events: Float64Array;
  private readonly peaks: Float32Array;
  private readonly starved: Uint32Array;
  private readonly listen: Float32Array;
  private readonly clock = { t: 'clock', frame: 0 };
  private readonly meters = { t: 'meters', frame: 0, peaks: new Array<number>(), master: [0, 0], starved: new Array<number>() };

  constructor(source: Source, rate: number, private readonly port: MessagePort) {
    const module = 'module' in source ? source.module : new WebAssembly.Module(source.bytes);
    const core = this.core = new WebAssembly.Instance(module).exports as ABI;
    this.version = core.init(rate);
    if (this.version !== 1) throw Error('Incompatible audio mixer');
    const buffer = core.memory.buffer;
    this.rings = core.area(10);
    this.block = core.area(11);
    const max = core.area(12);
    this.fields = core.area(13);
    this.samples = new Float32Array(buffer);
    this.gains = new Float32Array(buffer, core.area(0), this.rings * 2);
    this.direct = new Uint8Array(buffer, core.area(1), this.rings);
    this.mask = new Uint8Array(buffer, core.area(2), this.rings);
    this.request = new Float64Array(buffer, core.area(3), 5);
    this.left = new Float32Array(buffer, core.area(4), max);
    this.right = new Float32Array(buffer, core.area(5), max);
    this.shortLeft = this.left.subarray(0, DEFAULT_QUANTUM);
    this.shortRight = this.right.subarray(0, DEFAULT_QUANTUM);
    this.events = new Float64Array(buffer, core.area(6));
    this.peaks = new Float32Array(buffer, core.area(7));
    this.starved = new Uint32Array(buffer, core.area(8));
    this.listen = new Float32Array(buffer, core.area(9));
    this.meters.peaks.length = this.meters.starved.length = this.rings;
    this.meters.peaks.fill(0);
    this.meters.starved.fill(0);
  }

  process(now: number, left: Float32Array, right: Float32Array) {
    if (left.length > this.left.length) throw Error('Unsupported audio quantum');
    const count = this.core.process(now, left.length);
    if (left.length === DEFAULT_QUANTUM) {
      left.set(this.shortLeft);
      right.set(this.shortRight);
    } else {
      for (let i = 0; i < left.length; i++) {
        left[i] = this.left[i]!;
        right[i] = this.right[i]!;
      }
    }
    for (let i = 0; i < count; i++) this.report(i);
  }

  private report(index: number) {
    const e = this.events;
    const at = index * this.fields;
    const flags = e[at]!;
    if (flags & LISTEN) {
      const start = index * this.block * 2;
      const data = this.listen.slice(start, start + this.block * 2);
      this.port.postMessage({
        t: 'listen', id: e[at + 5], frame: e[at + 6], data, raw: !!e[at + 7], missingFrames: e[at + 8],
      }, [data.buffer]);
    }
    if (flags & CLOCK) {
      this.clock.frame = e[at + 1]!;
      this.port.postMessage(this.clock);
    }
    if (flags & METERS) {
      const m = this.meters;
      m.frame = e[at + 1]!;
      m.master[0] = e[at + 3]!;
      m.master[1] = e[at + 4]!;
      const n = m.peaks.length = m.starved.length = e[at + 2]!;
      const base = index * this.rings;
      for (let t = 0; t < n; t++) {
        m.peaks[t] = this.peaks[base + t]!;
        m.starved[t] = this.starved[base + t]!;
      }
      this.port.postMessage(m);
    }
  }
}
