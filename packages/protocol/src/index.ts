/**
 * wubl device protocol v0.3, carried as NAP-INC channel payloads
 * (napplet/naps@377bf93). One channel per device, opened by the shell.
 *
 * Flow: shell opens channel → device `hello` → shell `configure` → device `ready`
 * → per block: shell `render` → device `block` (exactly one reply per render).
 * Every event time is an absolute sample frame on the shell's clock.
 *
 * 0.2 (backward compatible with 0.1 devices): `hello.noteFx` declares per-note
 * effects, and render events gain `{ kind: 'fx', note, id, value }`, sent at the
 * frame of the note-on they modify (after param events, before the note-on).
 * Parameter locks (per-note param values) are handled by the shell with plain
 * `param` events; devices need nothing for them.
 *
 * 0.3 (backward compatible with 0.1 and 0.2 devices): `hello.sidechain: true`
 * declares a sidechain (modulator) input. The user picks its source (another
 * track's chain output, pre-fader, or the live input); the shell sends it as
 * `render.sidechain`, same encoding and length as `block.pcm`, aligned to the
 * same frames. No `sidechain` in a render means silence. Only devices that
 * declared it ever receive it. The shell delivers it to instruments today.
 *
 * 0.5: render events gain `{ kind: 'data', data }`, module-defined data on the
 * note clock. The protocol does not define any module's format: the shell sends
 * it only to a module whose format it knows, and the module validates it.
 */


export const PROTOCOL_VERSION = '0.5.0';

export type Role = 'instrument' | 'effect';
/** `f32`: interleaved stereo Float32Array (structured clone). `i16b64`: base64 Int16 fallback for runtimes that do not preserve typed arrays. */
export type Encoding = 'f32' | 'i16b64';
export type Pcm = Float32Array | string;

export interface ParamSpec {
  /** Stable id, unique per device. */
  readonly id: string;
  /** Short label shown under an encoder (≤ 8 chars reads best). */
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly default: number;
  /** `exp` maps encoder travel exponentially (frequencies, times). */
  readonly curve?: 'lin' | 'exp';
  readonly unit?: string;
  /** Snap increment in value units; for enums use `options`. */
  readonly step?: number;
  /** Enum labels: value is an index 0..options.length-1. */
  readonly options?: readonly string[];
}

/**
 * A per-note effect the instrument understands (protocol 0.2), e.g. slide or
 * accent on a single step. The shell stores values per note and sends them as
 * `fx` events just before that note's `on`. A note without a value for an fx
 * gets no event: the device uses `default` for it.
 */
export interface NoteFxSpec {
  /** Stable id, unique among the device's noteFx. Must not start with `p:` (reserved for parameter locks). */
  readonly id: string;
  /** 1–3 characters, uppercase (e.g. `SLD`), shown in tracker columns and step lanes. */
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly default: number;
  readonly step?: number;
  /** Enum labels: value is an index 0..options.length-1. */
  readonly options?: readonly string[];
  readonly unit?: string;
}

export interface PageSpec {
  readonly name: string;
  /** Up to four param ids, mapped to encoders Q W E R (blue, green, white, orange). */
  readonly params: readonly string[];
}

export interface Hello {
  readonly type: 'hello';
  readonly protocol: string;
  readonly name: string;
  readonly role: Role;
  readonly params: readonly ParamSpec[];
  readonly pages: readonly PageSpec[];
  readonly encodings: readonly Encoding[];
  /** Pixel size of the device's own surface, if it draws one. */
  readonly surface?: { readonly w: number; readonly h: number };
  /** Accent colour hint (#rrggbb). */
  readonly color?: string;
  /** Drum devices: names of their pads/voices, mapped to notes 36 + index. */
  readonly voices?: readonly string[];
  /** Per-note effects this instrument accepts (protocol 0.2). */
  readonly noteFx?: readonly NoteFxSpec[];
  /** Protocol 0.3: the device takes a sidechain (modulator) input, delivered as `render.sidechain`. */
  readonly sidechain?: true;
  /** Protocol 0.4: the device plays samples. The shell sends `sample.load` for each sample it needs and a `zone` event before each note-on that should play one. */
  readonly samples?: true;
  /**
   * Optional (additive, no version bump): the delay this device adds to its output, in frames at the configured
   * rate (lookahead, oversampling filters, FFT blocks). The shell delays the other paths of the mix by as much, so
   * everything stays aligned. Absent = 0. A whole number of frames, at most `MAX_LATENCY`.
   */
  readonly latency?: number;
  /**
   * Optional (additive, no version bump): the device's factory presets, so the shell can list, apply and search
   * them (PARAMS › PRESET, BROWSER, agent tools) next to INIT and the musician's own. A device that draws its own
   * preset picker should build it from this same list. Each is a complete or partial patch: params a preset leaves
   * out go to their defaults when it is applied. At most `MAX_PRESETS`.
   */
  readonly presets?: readonly PresetSpec[];
}

/** The most latency a device may declare (frames): one second at 48 kHz. */
export const MAX_LATENCY = 48000;

/** A factory preset declared in `hello.presets`. */
export interface PresetSpec {
  /** Unique per device, 1–16 characters, upper case, not `INIT` (the shell's own all-defaults preset). */
  readonly name: string;
  /** Param id → value. Every id is one of the device's params; every value is within that param's range. */
  readonly values: Readonly<Record<string, number>>;
  /** One line for people and agents choosing between presets (≤ 120 characters). */
  readonly note?: string;
}

/** The most factory presets a device may declare. */
export const MAX_PRESETS = 128;
/** The longest preset name: what the shell shows and stores. */
export const PRESET_NAME_MAX = 16;

/**
 * Protocol 0.4: which part of a stored sample the note-on of `note` at the
 * same `t` plays (always sent before that `on`). `start` and `frames` are in
 * frames of the sample; `semis` transposes it; `gain` is linear.
 */
export interface Zone {
  readonly sample: string;
  readonly start: number;
  readonly frames: number;
  readonly semis: number;
  readonly gain: number;
  readonly reverse?: boolean;
}

/** Protocol 0.4: the shell hands a sample to a device that declared `samples`. `pcm` is interleaved stereo at the configured rate. */
export interface SampleLoad { readonly type: 'sample.load'; readonly id: string; readonly frames: number; readonly pcm: Float32Array }
/** Protocol 0.4: the device may forget a sample. */
export interface SampleDrop { readonly type: 'sample.drop'; readonly id: string }

export interface Configure {
  readonly type: 'configure';
  readonly protocol: string;
  readonly sampleRate: number;
  readonly blockFrames: number;
  readonly channels: 2;
  readonly encoding: Encoding;
}

export interface Ready { readonly type: 'ready' }

export type DeviceEvent =
  /** Protocol 0.5: module-defined data on the same clock as notes. The payload's format belongs to the module, not
   * the protocol; the shell sends it only to modules whose format it knows, and devices ignore what they don't. */
  | { readonly t: number; readonly kind: 'data'; readonly data: unknown }
  | { readonly t: number; readonly kind: 'on'; readonly note: number; readonly vel: number }
  | { readonly t: number; readonly kind: 'off'; readonly note: number }
  | { readonly t: number; readonly kind: 'param'; readonly id: string; readonly value: number }
  /** Protocol 0.2: a per-note effect for the note-on of `note` at the same `t` (always sent before that `on`). */
  | { readonly t: number; readonly kind: 'fx'; readonly note: number; readonly id: string; readonly value: number }
  /** Protocol 0.4: the sample zone for the note-on of `note` at the same `t` (always sent before that `on`). */
  | ({ readonly t: number; readonly kind: 'zone'; readonly note: number } & Zone)
  | { readonly t: number; readonly kind: 'panic' };

export interface Render {
  readonly type: 'render';
  /** First absolute frame of the block. */
  readonly t0: number;
  readonly frames: number;
  /** Sorted by `t`; every `t` lies in [t0, t0 + frames). */
  readonly events: readonly DeviceEvent[];
  readonly bpm: number;
  readonly playing: boolean;
  /** Offline bounce. Live inputs must be silent. */
  readonly offline?: true;
  readonly recording?: true;
  /** Effects only: the input block, same encoding as `block.pcm`. */
  readonly input?: Pcm;
  /** Protocol 0.3, devices that declared `hello.sidechain` only: the sidechain block, same encoding as `block.pcm`. Absent = silence. */
  readonly sidechain?: Pcm;
}

export interface Block {
  readonly type: 'block';
  readonly t0: number;
  readonly frames: number;
  readonly pcm: Pcm;
  /** Optional: milliseconds the device spent rendering this block (its own clock). The module workbench reads it; the mixer ignores it. */
  readonly ms?: number;
}

/** Device → shell: the device's surface changed a parameter. The shell owns the value and echoes it back as an event. */
export interface ParamReport { readonly type: 'param'; readonly id: string; readonly value: number }
export interface StateGet { readonly type: 'state.get'; readonly id: string }
export interface State { readonly type: 'state'; readonly id: string; readonly state: unknown }
export interface StateSet { readonly type: 'state.set'; readonly state: unknown }
/** Device → shell: a fatal device-side error. */
export interface Fault { readonly type: 'fault'; readonly message: string }

export type ShellToDevice = { type: 'capture'; id: string } | Configure | Render | StateGet | StateSet | SampleLoad | SampleDrop;
export type DeviceToShell = Hello | Ready | Block | ParamReport | State | Fault;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

function validParam(p: unknown): p is ParamSpec {
  if (!isObj(p) || !isStr(p.id) || !isStr(p.name) || !isNum(p.min) || !isNum(p.max) || !isNum(p.default)) return false;
  if (p.min > p.max || p.default < p.min || p.default > p.max) return false;
  if (p.options !== undefined && (!Array.isArray(p.options) || !p.options.every(isStr))) return false;
  return true;
}

function validNoteFx(f: unknown): f is NoteFxSpec {
  if (!isObj(f) || !isStr(f.id) || f.id.length === 0 || f.id.startsWith('p:')) return false;
  if (!isStr(f.name) || f.name.length < 1 || f.name.length > 3) return false;
  if (!isNum(f.min) || !isNum(f.max) || !isNum(f.default) || f.min > f.max || f.default < f.min || f.default > f.max) return false;
  if (f.step !== undefined && !isNum(f.step)) return false;
  if (f.unit !== undefined && !isStr(f.unit)) return false;
  if (f.options !== undefined && (!Array.isArray(f.options) || !f.options.every(isStr))) return false;
  return true;
}

/**
 * Validate a device's hello. Returns a reason string on failure.
 * The shell never trusts device input: bad hellos stop the device.
 */
export function checkHello(m: unknown): Hello | string {
  if (!isObj(m) || m.type !== 'hello') return 'not a hello';
  if (!isStr(m.protocol) || major(m.protocol) !== major(PROTOCOL_VERSION)) return `protocol ${String(m.protocol)} unsupported`;
  if (!isStr(m.name) || m.name.length === 0 || m.name.length > 40) return 'bad name';
  if (m.role !== 'instrument' && m.role !== 'effect') return 'bad role';
  if (!Array.isArray(m.params) || m.params.length > 256 || !m.params.every(validParam)) return 'bad params';
  const ids = new Set((m.params as ParamSpec[]).map((p) => p.id));
  if (ids.size !== m.params.length) return 'duplicate param ids';
  if (!Array.isArray(m.pages) || m.pages.length > 64) return 'bad pages';
  for (const pg of m.pages as unknown[]) {
    if (!isObj(pg) || !isStr(pg.name) || !Array.isArray(pg.params) || pg.params.length > 4) return 'bad page';
    if (!pg.params.every((id) => isStr(id) && ids.has(id))) return `page ${String(pg.name)} names an unknown param`;
  }
  if (!Array.isArray(m.encodings) || !m.encodings.some((e) => e === 'f32' || e === 'i16b64')) return 'no supported encoding';
  if (m.surface !== undefined && (!isObj(m.surface) || !isNum(m.surface.w) || !isNum(m.surface.h))) return 'bad surface';
  if (m.noteFx !== undefined) {
    if (!Array.isArray(m.noteFx) || m.noteFx.length > 32 || !m.noteFx.every(validNoteFx)) return 'bad noteFx';
    if (new Set((m.noteFx as NoteFxSpec[]).map((f) => f.id)).size !== m.noteFx.length) return 'duplicate noteFx ids';
  }
  if (m.sidechain !== undefined && m.sidechain !== true) return 'bad sidechain';
  if (m.samples !== undefined && m.samples !== true) return 'bad samples';
  if (m.latency !== undefined && (typeof m.latency !== 'number' || !Number.isInteger(m.latency) || m.latency < 0 || m.latency > MAX_LATENCY)) return 'bad latency';
  if (m.presets !== undefined) {
    const bad = checkPresets(m.presets, m.params as ParamSpec[]);
    if (bad) return bad;
  }
  return m as unknown as Hello;
}

/** Why `presets` is not a valid `hello.presets` for these params, or null when it is. */
export function checkPresets(presets: unknown, params: readonly ParamSpec[]): string | null {
  if (!Array.isArray(presets) || presets.length > MAX_PRESETS) return 'bad presets';
  const specs = new Map(params.map((p) => [p.id, p]));
  const names = new Set<string>();
  for (const p of presets as unknown[]) {
    if (!isObj(p) || !isStr(p.name)) return 'bad preset';
    const name = p.name;
    if (name.length === 0 || name.length > PRESET_NAME_MAX || name !== name.trim().toUpperCase().replace(/\s+/g, ' ')) return `bad preset name ${JSON.stringify(name.slice(0, 40))}`;
    if (name === 'INIT') return 'preset INIT is the shell\'s own';
    if (names.has(name)) return `duplicate preset ${name}`;
    names.add(name);
    if (p.note !== undefined && (!isStr(p.note) || p.note.length > 120)) return `preset ${name}: bad note`;
    if (!isObj(p.values)) return `preset ${name}: bad values`;
    for (const [id, v] of Object.entries(p.values)) {
      const spec = specs.get(id);
      if (!spec) return `preset ${name} names an unknown param ${id}`;
      if (!isNum(v) || v < spec.min || v > spec.max) return `preset ${name}: ${id} out of range`;
    }
  }
  return null;
}

/** Pick the encoding: Float32 when both sides support it (cheapest, bit-exact on kehto), else base64 Int16. */
export function negotiateEncoding(device: readonly Encoding[], shell: readonly Encoding[] = ['f32', 'i16b64']): Encoding | null {
  for (const e of shell) if (device.includes(e)) return e;
  return null;
}

export function major(v: string): number {
  return Number.parseInt(v.split('.')[0] ?? '', 10);
}

// ---------------------------------------------------------------- PCM encoding

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodePcm(pcm: Float32Array, enc: Encoding): Pcm {
  if (enc === 'f32') return pcm;
  const i16 = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const v = pcm[i]!;
    i16[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
  }
  return toB64(new Uint8Array(i16.buffer));
}

/** Decode to interleaved stereo Float32. Returns null for malformed input or a wrong length. */
export function decodePcm(pcm: unknown, frames: number): Float32Array | null {
  const want = frames * 2;
  if (pcm instanceof Float32Array) return pcm.length === want ? pcm : null;
  if (typeof pcm !== 'string') return null;
  let bytes: Uint8Array;
  try { bytes = fromB64(pcm); } catch { return null; }
  if (bytes.byteLength !== want * 2) return null;
  const i16 = new Int16Array(bytes.buffer, bytes.byteOffset, want);
  const out = new Float32Array(want);
  for (let i = 0; i < want; i++) out[i] = i16[i]! / 32767;
  return out;
}

// ---------------------------------------------------------------- params

/** Map encoder travel 0..1 to a param value, honouring curve, step and options. */
export function paramFromUnit(p: ParamSpec, u: number): number {
  const x = Math.min(1, Math.max(0, u));
  if (p.options) return Math.round(x * (p.options.length - 1));
  let v = p.curve === 'exp' && p.min > 0 ? p.min * Math.pow(p.max / p.min, x) : p.min + (p.max - p.min) * x;
  if (p.step) v = Math.round(v / p.step) * p.step;
  return Math.min(p.max, Math.max(p.min, v));
}

/** Inverse of `paramFromUnit`. */
export function unitFromParam(p: ParamSpec, v: number): number {
  if (p.options) return p.options.length > 1 ? v / (p.options.length - 1) : 0;
  if (p.max === p.min) return 0;
  if (p.curve === 'exp' && p.min > 0) return Math.log(v / p.min) / Math.log(p.max / p.min);
  return (v - p.min) / (p.max - p.min);
}

/** Human-readable value for an encoder label. */
export function formatParam(p: ParamSpec, v: number): string {
  if (p.options) return p.options[Math.round(v)] ?? '?';
  const u = p.unit ?? '';
  if (u === 'Hz' && v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)}k`;
  if (u === 'ms' && v >= 1000) return `${(v / 1000).toFixed(2)}s`;
  if (u === '%') return `${Math.round(v)}%`;
  const digits = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
  return `${v.toFixed(p.step && p.step >= 1 ? 0 : digits)}${u === 'Hz' || u === 'ms' || u === 'dB' || u === 'st' ? u : ''}`;
}
