import { describe, expect, it, vi } from 'vitest';
import { compatible, MidiPorts, pushPort } from '../src/push/ports.ts';
import type { Store } from '../src/state.svelte.ts';

const port = (name: string | null) => pushPort({ name, id: 'id' });

describe('Push port recognition', () => {
  it.each([
    ['Ableton Push Live Port', 'push1', 'live'],
    ['AKAI Push User Port', 'push1', 'user'],
    ['Push', 'push1', 'live'],
    ['Push1', 'push1', 'live'],
    ['Push 1 MIDI 2', 'push1', 'user'],
    ['Ableton Push (Port 2)', 'push1', 'user'],
    ['Ableton Push 28:1', 'push1', 'user'],
    ['MIDIIN2 (Ableton Push) 4', 'push1', 'user'],
    ['MIDIOUT2 (Ableton Push 2) 4', 'push2', 'user'],
    ['Ableton Push 2', 'push2', 'live'],
    ['Push2 Live Port', 'push2', 'live'],
    ['Ableton Push 2 User Port', 'push2', 'user'],
    ['Ableton Push 2 28:0', 'push2', 'live'],
    ['Ableton Push 2:Ableton Push 2 MIDI 1 24:0', 'push2', 'live'],
    ['Ableton Push 2:Ableton Push 2 MIDI 2 24:1', 'push2', 'user'],
    ['Push3 Live Port', 'push3', 'live'],
    ['Ableton Push 3 (User Port)', 'push3', 'user'],
    ['Ableton AG - Ableton Push 3 - Live Port', 'push3', 'live'],
    ['Ableton Push 3 MIDI', 'push3', 'live'],
    ['MIDIIN2 (Ableton Push 3 MIDI) 4', 'push3', 'user'],
    ['MIDIOUT2 (Ableton Push 3 MIDI)', 'push3', 'user'],
    ['Ableton Push 3 MIDI Live Port 2', 'push3', 'live'],
    ['Ableton Push 3 User Port 3', 'push3', 'user'],
    ['Ableton Push 2 Live Port 3', 'push2', 'live'],
    ['Ableton Push 3:Ableton Push 3 MIDI 2 24:1', 'push3', 'user'],
    ['Ableton Push 3 28:0', 'push3', 'live'],
  ])('%s', (name, model, endpoint) => {
    expect(port(name)).toEqual({ name, model, id: 'id', port: endpoint });
  });

  it('excludes unrelated devices and the Push 3 external MIDI cable', () => {
    for (const name of [null, '', 'Other Push', 'Push Button', 'Ableton Push 4', 'Push4 Live Port', 'Push 20',
      'MIDIIN2 (Ableton Push 4)', 'Headphones', 'Loopback', 'Pushbutton', 'Ableton Move',
      'Ableton Push 3 (External Port)', 'Push3 External', 'Ableton Push 3 xPort', 'Ableton Push 3 24:2', 'Push3 Port3',
      'Ableton Push 3:Ableton Push 3 MIDI 3 24:2', 'Push 3 MIDI 3', 'Push 3 Port 3',
      'MIDIIN3 (Ableton Push 3 MIDI) 2', 'MIDIOUT3 (Ableton Push 3 MIDI)']) expect(port(name), String(name)).toBeNull();
  });

  it('pairs only endpoints of the same model and MIDI mode', () => {
    expect(compatible(port('Push 2')!, port('Push 2 User Port')!)).toBe(false);
    expect(compatible(port('Push')!, port('Push 2')!)).toBe(false);
    expect(compatible(port('Push 2')!, port('Push 3')!)).toBe(false);
    expect(compatible(port('Push3 Live Port')!, port('Push 3 User Port')!)).toBe(false);
    expect(compatible(port('MIDIIN2 (Ableton Push)')!, port('MIDIOUT2 (Ableton Push)')!)).toBe(true);
    expect(compatible(port('MIDIIN2 (Ableton Push 2) 4')!, port('MIDIOUT2 (Ableton Push 2) 3')!)).toBe(false);
    expect(compatible(port('MIDIIN2 (Ableton Push 2) 4')!, port('MIDIOUT2 (Ableton Push 2) 4')!)).toBe(true);
  });
});

function setup(desktop = false) {
  const host = {
    midiIn: vi.fn(() => false), noteOn: vi.fn(), noteOff: vi.fn(), renderBlocks: vi.fn(() => false),
    project: { tracks: [{ id: 'piano' }, { id: 'bass' }] }, track: 0, projectEpoch: 0,
  };
  const source = (id: string, name: string) => ({
    id, name, state: 'connected', close: vi.fn(async () => {}), onmidimessage: null,
  }) as unknown as MIDIInput;
  const keyboard = source('a', 'Keyboard'), push = source('b', 'Ableton Push 2 Live Port');
  const inputs = new Map([[keyboard.id, keyboard], [push.id, push]]);
  const access = { inputs, outputs: new Map() } as unknown as MIDIAccess;
  const changed = vi.fn(), route = vi.fn((input: MIDIInput, _data: Uint8Array) => input === push);
  const ports = new MidiPorts(host as unknown as Store, desktop, route, changed);
  ports.use(access);
  const event = (...bytes: number[]) => ({ data: Uint8Array.from(bytes) }) as MIDIMessageEvent;
  const message = (input: MIDIInput, ...bytes: number[]) => input.onmidimessage?.(event(...bytes));
  const rebind = () => access.onstatechange?.({} as MIDIConnectionEvent);
  return { ports, host, keyboard, push, inputs, access, changed, route, event, message, rebind };
}

describe('Web MIDI input ownership', () => {
  it('routes only the surface, including short pressure and unknown input, before MIDI learn', () => {
    const { host, route, push, keyboard, changed, message } = setup();
    expect(changed).toHaveBeenCalledWith([expect.objectContaining({ id: 'b' })], [], 2);
    message(push, 0xd0, 77);
    message(push, 0x90, 36, 112);
    message(push, 0xb0, 21, 127);
    expect(route).toHaveBeenCalledTimes(3);
    expect(host.noteOn).not.toHaveBeenCalled();
    expect(host.midiIn).not.toHaveBeenCalled();
    host.midiIn.mockReturnValueOnce(true);
    message(keyboard, 0x91, 36, 100);
    expect(host.midiIn).toHaveBeenCalledOnce();
    expect(host.noteOn).not.toHaveBeenCalled();
    message(keyboard, 0x91, 60, 100);
    expect(host.noteOn).toHaveBeenCalledWith(60, 100 / 127, undefined);
  });

  it('offers mappings first and never queues a refused key or its later release', () => {
    const { host, keyboard, message } = setup();
    host.renderBlocks.mockReturnValue(true);
    host.midiIn.mockReturnValueOnce(true);
    message(keyboard, 0x90, 60, 110); // learned target
    message(keyboard, 0x90, 62, 100); // performance note
    expect(host.renderBlocks).toHaveBeenCalledOnce();
    host.renderBlocks.mockReturnValue(false);
    message(keyboard, 0x80, 62, 0);
    expect(host.noteOn).not.toHaveBeenCalled();
    expect(host.noteOff).not.toHaveBeenCalled();
    message(keyboard, 0x90, 62, 112);
    expect(host.noteOn).toHaveBeenCalledWith(62, 112 / 127, undefined);
  });

  it('releases held keys on their original track even after a mapping or selection changes', () => {
    const { host, keyboard, message } = setup();
    message(keyboard, 0x90, 64, 100);
    host.track = 1;
    message(keyboard, 0x91, 64, 101);
    host.midiIn.mockReturnValue(true);
    message(keyboard, 0x80, 64, 0);
    message(keyboard, 0x81, 64, 0);
    message(keyboard, 0x81, 67, 0);
    expect(host.noteOff.mock.calls).toEqual([[64, undefined, 0], [64, undefined, 1]]);
  });

  it('handles note-on zero, reordering, release on unplug, and a stale event after removal', () => {
    const { host, keyboard, inputs, rebind, message, event } = setup();
    message(keyboard, 0x91, 60, 100);
    host.project.tracks.reverse();
    message(keyboard, 0x91, 60, 0);
    expect(host.noteOff).toHaveBeenCalledWith(60, undefined, 1);
    message(keyboard, 0x90, 64, 99);
    const stale = keyboard.onmidimessage!;
    inputs.delete(keyboard.id);
    rebind(); rebind();
    expect(host.noteOff).toHaveBeenLastCalledWith(64, undefined, 0);
    expect(host.noteOff).toHaveBeenCalledTimes(2);
    expect(keyboard.close).toHaveBeenCalledOnce();
    stale.call(keyboard, event(0x90, 1, 127));
    expect(host.noteOn).toHaveBeenCalledTimes(2);
  });

  it('upgrades access without a duplicate listener, preserving a newer song on release', () => {
    const { host, keyboard, ports, message, access } = setup();
    message(keyboard, 0x90, 64, 127);
    host.projectEpoch++;
    ports.use({ inputs: new Map(), outputs: new Map() } as unknown as MIDIAccess);
    expect(access.onstatechange).toBeNull();
    expect(keyboard.onmidimessage).toBeNull();
    expect(host.noteOff).not.toHaveBeenCalled();
  });

  it('leaves other native inputs alone, returns Push inputs to native on release', () => {
    const { ports, changed, keyboard, push } = setup(true);
    expect(changed).toHaveBeenCalledWith([expect.objectContaining({ model: 'push2' })], [], 1);
    expect(keyboard.onmidimessage).toBeNull();
    expect(push.onmidimessage).toBeTypeOf('function');
    ports.use(null);
    expect(push.onmidimessage).toBeNull();
    expect(keyboard.close).not.toHaveBeenCalled();
    expect(changed).toHaveBeenLastCalledWith([], [], 0);
  });
});
