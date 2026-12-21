import type { Store } from '../state.svelte.ts';
import { HeldNotes } from '../held-notes.ts';
import type { PushModel } from './protocol.ts';

export interface PushPort {
  id: string;
  name: string;
  model: PushModel;
  port: 'live' | 'user';
}

/** Push 1 is often just "Ableton Push". Keep recognition in sync with the native MIDI handoff.
 * The second endpoint is MIDIIN2 / MIDIOUT2 on Windows and nn:1 on ALSA. */
export function pushPort({ name, id }: Pick<MIDIPort, 'name' | 'id'>): PushPort | null {
  if (!name) return null;
  const parts = name.trim().toLowerCase().replace(/\)\s*\d+$/, ')').replace(/\s+\d+:[01]$/, '').split(/[^a-z0-9]+/).filter(Boolean);
  const i = parts.findIndex(s => /^push[123]?$/.test(s));
  if (i < 0 || (i && !['ableton', 'akai'].includes(parts[i - 1]!))) return null;
  const n = parts[i + 1] ?? '';
  if (parts[i] === 'push' && /^\d/.test(n) && !/^[123]$/.test(n)) return null;
  if (!i && parts[i] === 'push' && !['', '1', '2', '3', 'live', 'user', 'midi', 'port'].includes(n)) return null;
  const version = parts[i] === 'push' ? n : parts[i]!.slice(4);
  const model = version === '3' ? 'push3' : version === '2' ? 'push2' : 'push1';
  // Push 3 cable 3 connects external instruments. Never reserve it, use it
  // as a feedback destination, or confuse it with a companion surface port.
  // An explicit Live/User port can itself end in a Windows device ordinal.
  const named = parts.includes('live') || parts.includes('user');
  if (parts.some(p => ['external', 'xport', 'midiin3', 'midiout3', 'midi3'].includes(p)) ||
      /\d+:2$/.test(name.trim()) || (!named && parts.some((p, j) =>
        p === 'port3' || ((p === 'midi' || p === 'port') && parts[j + 1] === '3')))) return null;
  const user = parts.includes('user') || (!parts.includes('live') && /\b(?:midi(?:in|out)2|(?:midi|port)\s*2)\b|\d+:1$/i.test(name.trim()));
  return { id, name, model, port: user ? 'user' : 'live' };
}

export function compatible(input: PushPort, output: PushPort): boolean {
  if (input.model !== output.model || input.port !== output.port) return false;
  // Windows disambiguates connected copies with a suffix outside the parentheses.
  const instance = (p: PushPort) => p.name.match(/\)\s*(\d+)$/)?.[1];
  const a = instance(input), b = instance(output);
  return !a || !b || a === b;
}

/** Both endpoints can emit the same controls. MIDI does not expose a shared
 * hardware ID, so reserve the companion port of this generation as well. */
export function reservedBy(input: MIDIInput, chosen: PushPort): boolean {
  if (input.id === chosen.id) return true;
  const p = pushPort(input);
  return p?.model === chosen.model && p.port !== chosen.port;
}

function recognized(ports: Iterable<MIDIPort>): PushPort[] {
  const list = [];
  for (const p of ports) {
    const port = p.state === 'connected' && pushPort(p);
    if (port) list.push(port);
  }
  return list.sort((a, b) => a.port.localeCompare(b.port) || a.name.localeCompare(b.name));
}

type MidiHost = Pick<Store, 'midiIn' | 'noteOn' | 'noteOff' | 'renderBlocks' | 'project' | 'track' | 'projectEpoch'>;

/** A single Web MIDI input owner, even after upgrading to SysEx. Only the selected input
 * goes to the surface. The desktop engine handles all non-Push inputs itself. */
export class MidiPorts {
  access: MIDIAccess | null = null;
  private bound = new Map<MIDIInput, HeldNotes<number>>();

  constructor(private host: MidiHost, private desktop: boolean,
    private route: (input: MIDIInput, bytes: Uint8Array) => boolean,
    private changed: (inputs: PushPort[], outputs: PushPort[], count: number) => void) {}

  use(access: MIDIAccess | null): void {
    if (this.access) this.access.onstatechange = null;
    this.access = access;
    if (access) access.onstatechange = () => this.bind();
    this.bind();
  }

  private bind(): void {
    const access = this.access;
    for (const [input, held] of this.bound) {
      if (input.state === 'connected' && access?.inputs.get(input.id) === input) continue;
      input.onmidimessage = null;
      held.releaseAll();
      this.bound.delete(input);
      void input.close().catch(() => {});
    }
    if (access) for (const input of access.inputs.values()) {
      if (input.state !== 'connected' || this.bound.has(input) || (this.desktop && !pushPort(input))) continue;
      const held = new HeldNotes<number>(this.host);
      this.bound.set(input, held);
      input.onmidimessage = (e) => {
        const d = e.data;
        if (!d || this.bound.get(input) !== held || this.route(input, d) || d.length < 3) return;
        const mapped = this.host.midiIn(d);
        const cmd = d[0]! & 0xf0;
        const note = d[1]!;
        const key = (d[0]! & 15) * 128 + note;
        if (cmd === 0x90 && d[2]! > 0) {
          if (!mapped) held.press(key, note, d[2]! / 127);
        } else if (cmd === 0x80 || (cmd === 0x90 && d[2] === 0)) {
          held.release(key);
        }
      };
    }
    this.changed(recognized(access?.inputs.values() ?? []), recognized(access?.outputs.values() ?? []), this.bound.size);
  }

  /** End keyboard notes on a retiring port before it becomes a control surface. */
  reserve(chosen: PushPort): void {
    for (const [input, held] of this.bound) if (reservedBy(input, chosen)) held.releaseAll();
  }
}
