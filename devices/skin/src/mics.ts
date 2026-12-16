/**
 * The microphones (§11.15): close mics on each drum, an overhead pair that hears the whole kit (not a
 * cymbal bus), a room pair, and bleed, where every close mic also hears the instruments around it. The
 * overheads are a `MicPair` over the kit, so each instrument reaches them with its own level, arrival
 * time and high-frequency loss from where it sits; they are time-aligned to the close mics as an
 * engineer would. The snare's bottom mic is polarity-flipped against the top, as on a session. The room
 * is a small feedback delay network with no noise and an exact-zero settle.
 */
import { MicPair } from '@wubl/device';
import { OnePole, clamp01 } from './dsp.ts';

export const SOURCES = 10;
export const Src = { Kick: 0, SnareTop: 1, SnareBottom: 2, Hat: 3, FloorTom: 4, MidTom: 5, HighTom: 6, Ride: 7, Crash: 8, Perc: 9 } as const;
/** Where each source sits across the kit, 0 (drummer's left) … 1 (right). */
export const KIT_X: readonly number[] = [0.5, 0.38, 0.38, 0.18, 0.78, 0.6, 0.45, 0.85, 0.25, 0.68];
/**
 * The overheads hear the kit as three places (from 1.5 m up, neighbours merge): the hat side (hats,
 * crash, high tom), the middle (kick, snare) and the ride side (floor and mid toms, ride, hand
 * percussion). The close mics keep all ten, so the image stays as wide as WIDTH asks.
 */
const OH_OF: readonly number[] = [1, 1, 1, 0, 2, 2, 0, 2, 0, 2];
const OH_X: readonly number[] = [0.22, 0.45, 0.76];
const OH_SPREAD: readonly number[] = [0.25, 0.3, 0.3];

/** A small stereo room: four delay lines, Householder feedback, damping in the loop. */
export class Room {
  private readonly lines: Float64Array[];
  private readonly len = new Int32Array(4);
  private readonly pos = new Int32Array(4);
  private readonly g = new Float64Array(4);
  private readonly lp = new Float64Array(4);
  private readonly pre: Float64Array; private preW = 0; private preN = 1;
  private damp = 0.3;
  private quiet = 0; private idle = true;
  readonly out = new Float64Array(2);
  constructor(readonly sampleRate: number) {
    const max = Math.ceil(0.12 * sampleRate) + 4;
    this.lines = [0, 1, 2, 3].map(() => new Float64Array(max));
    this.pre = new Float64Array(Math.ceil(0.04 * sampleRate) + 2);
  }
  configure(size: number, t60: number, dark: number): void {
    const base = [29.7, 37.1, 43.3, 53.9];
    const s = 0.45 + 1.1 * clamp01(size);
    for (let i = 0; i < 4; i++) {
      const L = Math.min(this.lines[i]!.length - 2, Math.round((base[i]! * s * this.sampleRate) / 1000));
      this.len[i] = L;
      this.g[i] = Math.pow(10, (-3 * L) / (Math.max(0.1, t60) * this.sampleRate));
    }
    this.damp = 0.15 + 0.6 * clamp01(dark);
    this.preN = Math.max(1, Math.min(this.pre.length - 1, Math.round((0.004 + 0.018 * clamp01(size)) * this.sampleRate)));
  }
  get active(): boolean { return !this.idle; }
  process(x: number): void {
    if (this.idle && x === 0) { this.out[0] = 0; this.out[1] = 0; return; }
    this.idle = false;
    // Pre-delay.
    const P = this.pre; let rp = this.preW - this.preN; if (rp < 0) rp += P.length;
    const xin = P[rp]!; P[this.preW] = x; this.preW = this.preW + 1 >= P.length ? 0 : this.preW + 1;
    let sum = 0; const v = this.lp;
    for (let i = 0; i < 4; i++) {
      const b = this.lines[i]!; let p = this.pos[i]! - this.len[i]!; if (p < 0) p += b.length;
      v[i] = v[i]! + (b[p]! * this.g[i]! - v[i]!) * (1 - this.damp);
      sum += v[i]!;
    }
    const h = 0.5 * sum;
    let peak = Math.abs(xin);
    for (let i = 0; i < 4; i++) {
      const b = this.lines[i]!; const w = v[i]! - h + xin * 0.5;
      b[this.pos[i]!] = w; if (Math.abs(w) > peak) peak = Math.abs(w);
      this.pos[i] = this.pos[i]! + 1 >= b.length ? 0 : this.pos[i]! + 1;
    }
    this.out[0] = v[0]! - v[2]! + 0.5 * v[1]!; this.out[1] = v[1]! - v[3]! + 0.5 * v[2]!;
    if (peak < 1e-10 && x === 0) { if (++this.quiet > this.lines[0]!.length + P.length) this.clear(); } else this.quiet = 0;
  }
  clear(): void { for (const b of this.lines) b.fill(0); this.pre.fill(0); this.lp.fill(0); this.idle = true; this.quiet = 0; this.out[0] = 0; this.out[1] = 0; }
}

export interface MixSettings {
  readonly close: number; readonly oh: number; readonly room: number; readonly bleed: number;
  readonly distance: number; readonly position: number; readonly width: number; readonly air: number;
  /** How coloured the chain is (preamps, tape): 0 clean … 1 characterful. */
  readonly colour: number;
  readonly gain: number;
}

/** Close mics + overheads + room, summed to a stereo kit. */
export class Mics {
  readonly oh: MicPair;
  readonly room: Room;
  private readonly ohOut = new Float64Array(2);
  /** This sample's inputs: close (what the close mic on each source hears) and full (the whole object). */
  readonly close = new Float64Array(SOURCES);
  readonly full = new Float64Array(SOURCES);
  private readonly panL = new Float64Array(SOURCES); private readonly panR = new Float64Array(SOURCES);
  private gClose = 0.7; private gOh = 0.7; private gRoom = 0.4; private bleed = 0.4; private colour = 0;
  private gain = 1;
  private readonly tiltL = new OnePole(); private readonly tiltR = new OnePole();
  private tilt = 0;
  readonly out = new Float64Array(2);
  constructor(readonly sampleRate: number) {
    this.oh = new MicPair(sampleRate, OH_X.length, { size: 1.6, reflections: true });
    for (let i = 0; i < OH_X.length; i++) this.oh.setSource(i, { x: OH_X[i]!, spread: OH_SPREAD[i]! });
    this.room = new Room(sampleRate);
  }
  configure(m: MixSettings): void {
    const d = clamp01(m.distance);
    // DISTANCE moves the balance from the close mics to the room, and lifts the overheads.
    this.gClose = clamp01(m.close) * (1 - 0.65 * d);
    this.gOh = clamp01(m.oh) * (0.75 + 0.4 * d);
    this.gRoom = clamp01(m.room) * (0.25 + 1.3 * d);
    this.bleed = clamp01(m.bleed);
    this.colour = clamp01(m.colour);
    this.gain = m.gain;
    this.oh.setPerspective({ distance: 0.12 + 0.55 * d, position: 0.5, width: clamp01(m.width), air: clamp01(m.air) });
    // Close mics panned to where each drum sits, as wide as WIDTH (drummer's perspective).
    const w = clamp01(m.width);
    for (let i = 0; i < SOURCES; i++) {
      const p = 0.5 + (KIT_X[i]! - 0.5) * (0.3 + 1.3 * w);
      const a = (Math.max(0, Math.min(1, p)) * Math.PI) / 2;
      this.panL[i] = Math.cos(a); this.panR[i] = Math.sin(a);
    }
    // A coloured chain: a darker top and a little saturation.
    this.tilt = this.colour;
    this.tiltL.set(18000 - 9000 * this.colour, this.sampleRate); this.tiltR.set(18000 - 9000 * this.colour, this.sampleRate);
  }
  get active(): boolean { return this.room.active; }
  /**
   * Let the overheads' gains and delays reach their targets at once (they glide while sounding, so a
   * move under a playing kit is smooth). Called when the kit is silent, so a change made between notes,
   * or a project just opened, sounds the same as a kit set up that way from the start. `MicPair` snaps
   * on its first update only; this re-arms that (a `MicPair.snap()` is a library candidate).
   */
  settle(): void {
    (this.oh as unknown as { first: boolean }).first = true;
    this.oh.setPerspective(this.oh.perspective);
    this.oh.clear();
  }
  /** Mix this sample's inputs (and clear them). */
  process(): void {
    const c = this.close; const f = this.full;
    // Bleed: every close mic hears its neighbours (the hats in the snare mic, the kick everywhere).
    const b = this.bleed;
    if (b > 0) {
      const hat = f[Src.Hat]!; const kick = f[Src.Kick]!; const sn = f[Src.SnareTop]!; const cym = f[Src.Ride]! + f[Src.Crash]!;
      c[Src.SnareTop] = c[Src.SnareTop]! + b * (0.35 * hat + 0.12 * kick + 0.08 * cym);
      c[Src.Kick] = c[Src.Kick]! + b * 0.12 * sn;
      c[Src.FloorTom] = c[Src.FloorTom]! + b * (0.15 * sn + 0.12 * cym + 0.1 * kick);
      c[Src.MidTom] = c[Src.MidTom]! + b * (0.18 * sn + 0.12 * cym);
      c[Src.HighTom] = c[Src.HighTom]! + b * (0.2 * sn + 0.15 * hat);
    }
    let l = 0; let r = 0; let mono = 0;
    for (let i = 0; i < SOURCES; i++) {
      const x = c[i]!;
      if (x !== 0) { l += x * this.panL[i]!; r += x * this.panR[i]!; }
      const y = f[i]!;
      if (y !== 0) { this.oh.input(OH_OF[i]!, y); mono += y * (i === Src.Kick ? 0.6 : 1); }
      c[i] = 0; f[i] = 0;
    }
    this.oh.process(this.ohOut);
    this.room.process(mono * 0.35);
    let L = l * this.gClose + this.ohOut[0]! * this.gOh + this.room.out[0]! * this.gRoom;
    let R = r * this.gClose + this.ohOut[1]! * this.gOh + this.room.out[1]! * this.gRoom;
    if (this.tilt > 0) {
      L = this.tiltL.process(L); R = this.tiltR.process(R);
      const k = 0.25 * this.tilt;
      L = L / (1 + k * Math.abs(L)); R = R / (1 + k * Math.abs(R));
    }
    this.out[0] = L * this.gain; this.out[1] = R * this.gain;
  }
  clear(): void { this.oh.clear(); this.room.clear(); this.close.fill(0); this.full.fill(0); this.tiltL.reset(); this.tiltR.reset(); this.out[0] = 0; this.out[1] = 0; }
}
