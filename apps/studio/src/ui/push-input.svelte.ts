import type { Store } from '../state.svelte.ts';
import { CC, P3, type PushFrame } from '../push/protocol.ts';

/** Controls share one number space: buttons are their CC, pads are 128 + note. */
export const PAD = 128;
export const padIndex = (note: number) => (7 - Math.floor((note - 36) / 8)) * 8 + (note - 36) % 8;
export function liveKey(frame: PushFrame, id: number): boolean {
  return id >= PAD ? frame.livePads.includes(padIndex(id - PAD)) : frame.liveButtons.includes(id);
}
export const modifiers: number[] = [CC.shift, CC.select, CC.delete, CC.duplicate, CC.new, P3.new, CC.record, CC.solo, CC.mute, CC.stop, CC.repeat, CC.sustain, CC.layout, CC.automate];

/** Turns gestures on the flat and 3D surfaces into the MIDI a real Push would send. */
export class PushInput {
  held = $state<Record<number, boolean>>({});
  latch = $state<number | null>(null);
  private pointers = new Map<number, number>();
  private members = new Map<number, number>();

  constructor(private store: Store, private mpe: boolean) {}

  private button(cc: number, down: boolean) { this.store.push.handle([0xb0, cc, down ? 127 : 0]); }

  send = (bytes: number[], fine = false) => {
    const shift = fine && !this.held[CC.shift];
    if (shift) this.button(CC.shift, true);
    this.store.push.handle(bytes);
    if (shift) this.button(CC.shift, false);
    if (this.latch !== null && (bytes[0] !== 0x90 || !bytes[2])) this.unlatch();
  };

  /** Shift + touch strip sets the velocity, in percent. */
  strip(value: number) {
    const bend = Math.round(value * 16320 / 100);
    this.send([0xe0, bend & 127, bend >> 7], true);
  }

  down(id: number, fine: boolean, velocity: number) {
    if (this.latch === id) { this.unlatch(true); return; }
    if (this.held[id]) return;
    if (this.mpe && id >= PAD) {
      const taken = new Set(this.members.values());
      let channel = 1;
      while (taken.has(channel)) channel++;
      if (channel > 15) return;
      this.members.set(id, channel);
    }
    this.held[id] = true;
    const shift = fine && !this.held[CC.shift];
    if (shift) this.button(CC.shift, true);
    if (id < PAD) this.button(id, true);
    else this.store.push.handle([0x90 | (this.members.get(id) ?? 0), id - PAD, velocity]);
    if (shift) this.button(CC.shift, false);
  }

  up(id: number) {
    if (!this.held[id] || this.latch === id) return;
    delete this.held[id];
    if (id < PAD) this.button(id, false);
    else {
      this.store.push.handle([0x80 | (this.members.get(id) ?? 0), id - PAD, 0]);
      this.members.delete(id);
    }
    this.unlatch();
  }

  private unlatch(cancel = false) {
    if (this.latch === null) return;
    if (cancel) this.store.push.cancelButton(this.latch);
    else this.button(this.latch, false);
    delete this.held[this.latch];
    this.latch = null;
  }

  /** Right-click holds a modifier for the next gesture, so a mouse can press combinations. */
  right(id: number) {
    if (!modifiers.includes(id) || this.pointers.has(id)) return;
    const cancel = this.latch === id;
    this.unlatch(true);
    if (!cancel) { this.down(id, false, 0); this.latch = id; }
  }

  pressed(id: number): boolean { return this.pointers.has(id); }

  /** The pointer that presses a control owns it until it lifts. The caller captures it. */
  press(e: PointerEvent, id: number): boolean {
    if (e.button !== 0 || this.pointers.has(id)) return false;
    this.pointers.set(id, e.pointerId);
    const v = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : this.store.velocity;
    this.down(id, e.shiftKey, Math.max(1, Math.round(v * 127)));
    this.express(e, id, 0, 0);
    return true;
  }

  /** Distance from where the finger landed, in pads: right and up are positive. */
  express(e: PointerEvent, id: number, x: number, y: number) {
    const channel = this.members.get(id);
    if (!channel || this.pointers.get(id) !== e.pointerId) return;
    // A pad width bends one semitone in the hardware's ±48 semitone range.
    const bend = Math.min(16383, Math.max(0, Math.round(8192 + x * 8192 / 48)));
    this.store.push.handle([0xe0 | channel, bend & 127, bend >> 7]);
    this.store.push.handle([0xb0 | channel, 74, Math.min(127, Math.max(0, Math.round(64 + y * 64)))]);
    if (e.pointerType !== 'mouse') this.store.push.handle([0xd0 | channel, Math.round(e.pressure * 127)]);
  }

  lift(e: PointerEvent, id: number) {
    if (this.pointers.get(id) !== e.pointerId) return;
    this.pointers.delete(id);
    if (e.type !== 'pointerup' && id < PAD) {
      this.store.push.cancelButton(id);
      delete this.held[id];
      this.unlatch(true);
    } else this.up(id);
  }

  release() {
    if (Object.keys(this.held).length) this.store.push.release();
    this.pointers.clear();
    this.members.clear();
    this.held = {};
    this.latch = null;
  }
}

type Send = PushInput['send'];

export function turnKnob(send: Send, cc: number, delta: number, shift: boolean) {
  if (delta) send([0xb0, cc, Math.max(-63, Math.min(63, delta)) & 127], shift);
}
export function pressKnob(send: Send, pressCC: number | undefined) {
  if (pressCC === undefined) return;
  send([0xb0, pressCC, 127]);
  send([0xb0, pressCC, 0]);
}

/** One finger on an encoder: touch, drag up or down to turn, or click to press. */
export class KnobDrag {
  private y: number;
  private moved = false;
  private ended = false;

  constructor(e: PointerEvent, private send: Send, private cc: number, private pressCC?: number) {
    this.y = e.clientY;
    this.touch(true, e.shiftKey);
  }
  private touch(on: boolean, shift = false) {
    const { cc } = this;
    const note = cc === P3.jog ? 11 : cc === CC.tempo ? 10 : cc === CC.swing ? 9 : cc - CC.encoder;
    this.send([0x90, note, on ? 127 : 0], shift);
  }
  move(e: PointerEvent) {
    const delta = Math.trunc((this.y - e.clientY) / 4);
    if (delta) this.moved = true;
    this.y -= delta * 4;
    turnKnob(this.send, this.cc, delta, e.shiftKey);
  }
  end(click: boolean) {
    if (this.ended) return;
    this.ended = true;
    this.touch(false);
    if (click && !this.moved) pressKnob(this.send, this.pressCC);
  }
}
