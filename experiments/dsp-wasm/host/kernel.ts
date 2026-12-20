import type { DeviceProcessor } from '../../../packages/device/src/core.ts';

export const WASM_MAX_FRAMES = 8192;
const ABI_VERSION = 4;
const MEMORY_BYTES = 524288;

export const WASM_PARAM_IDS = {
  poly: [
    'wave1', 'wave2', 'detune', 'tune2', 'osc1', 'osc2', 'sub', 'noise',
    'cutoff', 'res', 'envamt', 'keytrk', 'fatk', 'fdec', 'fsus', 'frel',
    'atk', 'dec', 'sus', 'rel', 'glide', 'unison', 'spread', 'drive',
  ],
  'fx-saturate': ['type', 'drive', 'tone', 'out', 'mix'],
} as const;

export type WasmDeviceKind = keyof typeof WASM_PARAM_IDS;
const KIND_ID: Readonly<Record<WasmDeviceKind, number>> = { poly: 1, 'fx-saturate': 2 };

export interface PolyExpression {
  readonly action: 'expression';
  readonly note: number;
  readonly bend: number;
  readonly slide: number;
  readonly pressure: number;
}

export function isPolyExpression(data: unknown): data is PolyExpression {
  if (!data || typeof data !== 'object') return false;
  const { action, note, bend, slide, pressure } = data as Partial<PolyExpression>;
  return action === 'expression' && Number.isFinite(note) && Number.isFinite(bend)
    && Number.isFinite(slide) && Number.isFinite(pressure);
}

interface KernelExports extends WebAssembly.Exports {
  readonly memory: WebAssembly.Memory;
  dsp_select(slot: number): number;
  dsp_abi_version(): number;
  dsp_kind(): number;
  dsp_latency(): number;
  dsp_max_frames(): number;
  dsp_param_count(): number;
  dsp_input_ptr(): number;
  dsp_output_ptr(): number;
  dsp_init(sampleRate: number): number;
  dsp_param(index: number, value: number): number;
  dsp_note_on(note: number, velocity: number): number;
  dsp_note_off(note: number): number;
  dsp_expression(note: number, bend: number, slide: number, pressure: number): number;
  dsp_panic(): number;
  dsp_checkpoint(slot: number): number;
  dsp_restore(slot: number): number;
  dsp_render(frames: number): number;
}

function checkStatus(status: number, operation: string): void {
  if (status !== 0) throw new RangeError(`WASM DSP ${operation} failed (${status})`);
}

interface Bank {
  exports: KernelExports;
  used: boolean[];
}

function checkAddress(address: number, bytes: number): void {
  if (!Number.isInteger(address) || address < 0 || address % 4 !== 0 || address + bytes > MEMORY_BYTES) {
    throw new RangeError('Invalid WASM DSP buffer address');
  }
}

function createBank(kind: WasmDeviceKind, module: WebAssembly.Module): Bank {
  if (WebAssembly.Module.imports(module).length) throw Error('WASM DSP kernels must have no imports');
  const exports = new WebAssembly.Instance(module).exports as KernelExports;
  if (typeof exports.dsp_select !== 'function' || exports.dsp_abi_version() !== ABI_VERSION ||
      exports.dsp_kind() !== KIND_ID[kind] || exports.dsp_param_count() !== WASM_PARAM_IDS[kind].length ||
      typeof exports.dsp_expression !== 'function' || exports.memory.buffer.byteLength !== MEMORY_BYTES) {
    throw Error(`Invalid WASM DSP ABI for ${kind}`);
  }
  const ranges: { start: number; end: number }[] = [];
  for (let slot = 0; slot < 8; slot++) {
    checkStatus(exports.dsp_select(slot), 'selection');
    const frames = slot === 0 ? WASM_MAX_FRAMES : 512;
    if (exports.dsp_max_frames() !== frames) throw Error('Invalid WASM DSP slot size');
    for (const start of [exports.dsp_input_ptr(), exports.dsp_output_ptr()]) {
      const end = start + frames * 2 * Float32Array.BYTES_PER_ELEMENT;
      checkAddress(start, end - start);
      if (ranges.some(range => start < range.end && end > range.start)) throw Error('Overlapping WASM DSP buffers');
      ranges.push({ start, end });
    }
  }
  checkStatus(exports.dsp_select(0), 'selection');
  return { exports, used: Array(8).fill(false) };
}

/** One owner per trusted worker/worklet. Never accepts modules from a device. */
export class WasmKernelPool {
  private readonly banks = new Map<WasmDeviceKind, Bank[]>();
  constructor(private readonly modules: Record<WasmDeviceKind, WebAssembly.Module>, private readonly rate: number) {}

  acquire(kind: WasmDeviceKind): WasmKernel {
    let banks = this.banks.get(kind);
    if (!banks) { banks = []; this.banks.set(kind, banks); }
    let bank = banks.find(candidate => candidate.used.includes(false));
    if (!bank) {
      if (banks.length >= 16) throw Error('WASM DSP pool at capacity');
      bank = createBank(kind, this.modules[kind]);
      banks.push(bank);
    }
    const index = bank.used.indexOf(false);
    bank.used[index] = true;
    const owned = bank;
    const release = () => {
      owned.used[index] = false;
      if (!owned.used.includes(true)) banks.splice(banks.indexOf(owned), 1);
    };
    try { return new WasmKernel(kind, this.modules[kind], this.rate, { bank, index, release }); }
    catch (error) { release(); throw error; }
  }
  get instances(): number { return [...this.banks.values()].reduce((n, banks) => n + banks.length, 0); }
}

interface Lease { bank: Bank; index: number; release(): void }

/** Views are borrowed until the next render or close. Only trusted synchronous chains may retain them. */
export class WasmKernel {
  readonly kind: WasmDeviceKind;
  readonly latency: number;
  private inputView: Float32Array | undefined;
  private outputView: Float32Array | undefined;
  private readonly exports: KernelExports;
  private readonly index: number;
  private readonly release?: () => void;
  private readonly maxFrames: number;
  private closed = false;

  constructor(kind: WasmDeviceKind, module: WebAssembly.Module, sampleRate: number, lease?: Lease) {
    const bank = lease?.bank ?? createBank(kind, module);
    this.exports = bank.exports;
    this.index = lease?.index ?? 0;
    this.release = lease?.release;
    this.maxFrames = this.index === 0 ? WASM_MAX_FRAMES : 512;
    this.select();
    checkStatus(this.exports.dsp_init(sampleRate), 'initialization');
    this.kind = kind;
    this.latency = this.exports.dsp_latency();
    const samples = this.maxFrames * 2;
    this.inputView = new Float32Array(this.exports.memory.buffer, this.exports.dsp_input_ptr(), samples);
    this.outputView = new Float32Array(this.exports.memory.buffer, this.exports.dsp_output_ptr(), samples);
    this.inputView.fill(0);
    this.outputView.fill(0);
  }
  private select(): void {
    if (this.closed) throw Error('WASM DSP kernel is closed');
    checkStatus(this.exports.dsp_select(this.index), 'selection');
  }
  get input(): Float32Array { this.select(); return this.inputView!; }
  get output(): Float32Array { this.select(); return this.outputView!; }
  close(): void {
    if (this.closed) return;
    this.inputView = undefined;
    this.outputView = undefined;
    this.closed = true;
    this.release?.();
  }
  param(index: number, value: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= WASM_PARAM_IDS[this.kind].length) {
      throw new RangeError(`Invalid ${this.kind} WASM DSP parameter index`);
    }
    this.select();
    checkStatus(this.exports.dsp_param(index, value), 'parameter');
  }
  noteOn(note: number, velocity: number): void {
    this.select(); checkStatus(this.exports.dsp_note_on(note, velocity), 'note-on');
  }
  noteOff(note: number): void { this.select(); checkStatus(this.exports.dsp_note_off(note), 'note-off'); }
  expression(note: number, bend: number, slide: number, pressure: number): void {
    this.select(); checkStatus(this.exports.dsp_expression(note, bend, slide, pressure), 'expression');
  }
  panic(): void { this.select(); checkStatus(this.exports.dsp_panic(), 'panic'); }
  checkpoint(slot = 0): void {
    if (slot !== 0 && slot !== 1) throw new RangeError('Invalid checkpoint slot');
    this.select(); checkStatus(this.exports.dsp_checkpoint(slot), 'checkpoint');
  }
  restore(slot = 0): void {
    if (slot !== 0 && slot !== 1) throw new RangeError('Invalid checkpoint slot');
    this.select(); checkStatus(this.exports.dsp_restore(slot), 'restore');
  }
  render(frames: number): void {
    if (!Number.isInteger(frames) || frames < 1 || frames > this.maxFrames) throw new RangeError('Invalid WASM DSP segment length');
    this.select(); checkStatus(this.exports.dsp_render(frames), 'render');
  }
}

/** Adapt the kernel to the event splitting and parameter state of createDeviceCore. */
export function createWasmDeviceProcessor(
  kind: WasmDeviceKind, module: WebAssembly.Module, sampleRate: number,
): DeviceProcessor {
  const kernel = new WasmKernel(kind, module, sampleRate);
  const ids: readonly string[] = WASM_PARAM_IDS[kind];
  return {
    param(id, value) {
      const index = ids.indexOf(id);
      if (index >= 0) kernel.param(index, value);
    },
    noteOn(note, velocity) { kernel.noteOn(note, velocity); },
    noteOff(note) { kernel.noteOff(note); },
    data(data) {
      if (kind === 'poly' && isPolyExpression(data)) kernel.expression(data.note, data.bend, data.slide, data.pressure);
    },
    panic() { kernel.panic(); },
    render(out, offset, frames, context) {
      const samples = frames * 2;
      const start = offset * 2;
      if (kind === 'fx-saturate') {
        const input = kernel.input;
        if (context.input) {
          for (let i = 0; i < samples; i++) input[i] = context.input[start + i]!;
        } else {
          input.fill(0, 0, samples);
        }
      }
      kernel.render(frames);
      const output = kernel.output;
      for (let i = 0; i < samples; i++) out[start + i] = output[i]!;
    },
  };
}
