import { describe, expect, it, vi } from 'vitest';
import { SettingsRegistry, validate } from '../src/settings/registry.ts';
import { field, flag, json, memoryKV, raw, SETTINGS_KEY } from '../src/settings/storage.ts';
import { defineSection, text } from '../src/settings/types.ts';
import { song } from './agent-session.ts';

// Installing the app's bindings also attaches the agent. Keep its vault and connections closed.
vi.mock('../src/agent/state.svelte.ts', () => ({
  agentPanel: () => ({ budget: 50, team: { max: 2, mode: 'own' }, webMcp: false, mcp: null }),
}));

async function install(input = 'mic') {
  // A fresh singleton for each restart, backed by the same storage format as the studio.
  vi.resetModules();
  vi.stubGlobal('localStorage', memoryKV({ [SETTINGS_KEY]: JSON.stringify({ 'audio.input': input, 'audio.output': 'usb' }) }));
  const store = song();
  const inputs = [{ id: 'mic', name: 'Mic' }, { id: 'headset', name: 'Buds', bluetooth: true }];
  const output = { id: 'usb', name: 'Interface' };
  const studio = Object.assign(store.studio, {
    audio: { pickInput: true, pickOutput: true, canMonitor: true },
    inputDevice: null as string | null, outputDevice: null as string | null, monitoring: false,
    soundDevices: async () => ({ inputs, outputs: [output] }),
    setInputDevice: vi.fn(async (id: string | null) => { store.studio.inputDevice = id; return false; }),
    setOutputDevice: vi.fn(async (id: string | null) => { store.studio.outputDevice = id; }),
    setMonitoring: vi.fn(), unmuteOutput: vi.fn(), testSound: vi.fn(),
  });
  // Vitest does not compile runes. Retain the actual watchers so we can tick them after an external edit.
  const effects = new Set<() => void>();
  const effect = (run: () => void) => { effects.add(run); run(); };
  vi.stubGlobal('$effect', Object.assign(effect, { root: (run: () => void) => { run(); return () => effects.clear(); } }));
  const { installSettings, setShellHooks } = await import('../src/settings/bind.ts');
  const live = await import('../src/settings/live.svelte.ts');
  const reset = vi.spyOn(live.settings, 'reset');
  installSettings(store);
  return { ...live, store, studio, output, reset, setShellHooks, flush: () => effects.forEach((run) => run()) };
}

describe('studio settings after restart', () => {
  it('restores a connected input, then persists a replacement and an edit from outside settings', async () => {
    const { settings, useSetting, settingsRev, studio, store, flush } = await install();
    const options = await settings.binding('audio.input')!.options!();
    expect(options).toContainEqual({ id: 'headset', label: 'Buds (Bluetooth)' });
    expect(studio.setInputDevice).toHaveBeenCalledExactlyOnceWith('mic');
    expect(useSetting('audio.input')).toBe('mic');
    const before = settingsRev.n;
    settings.set('audio.input', 'headset');
    expect(studio.inputDevice).toBe('headset');
    expect(settings.kept('audio.input')).toBe('headset');
    expect(settingsRev.n).toBe(before + 1);
    store.recordSetup = { ...store.recordSetup, countIn: 4 };
    flush();
    expect(settings.kept('audio.count_in')).toBe(4);
  });

  it('keeps the default input selected when the saved device is unplugged', async () => {
    const { settings, studio, reset } = await install('unplugged');
    await settings.binding('audio.input')!.options!();
    expect(reset).toHaveBeenCalledWith('audio.input');
    expect(studio.setInputDevice).not.toHaveBeenCalled();
    expect(settings.isDefault('audio.input')).toBe(true);
  });

  it('keeps explicit horizon locks separate from the adaptive display and count-in', async () => {
    const { openSettings, settingsRev, settings, store } = await install();
    openSettings('audio.horizon');
    expect(settingsRev).toMatchObject({ open: true, focus: 'audio.horizon' });
    settings.set('audio.count_in', 2);
    settings.set('audio.horizon', 150);
    store.horizon = 70;
    expect(settings.get('audio.horizon')).toBe(150);
    expect(store.recordSetup.countIn).toBe(2);
  });

  it('offers fixes only for actionable output alerts and resets the sound check on a device change', async () => {
    const { settings, studio, output, store } = await install();
    const prompt = settings.binding('audio.output')!.prompt!;
    expect(studio.outputDevice).toBe('usb');
    expect(await settings.binding('audio.output')!.options!()).toEqual([{ id: 'usb', label: 'Interface' }]);
    expect(prompt()).toBeNull();
    store.audioOutput = { id: null, name: '' };
    expect(prompt()).toEqual({ text: 'NO OUTPUT', alert: true, buttons: [] });
    store.audioOutput = { ...output, muted: true };
    const muted = prompt()!;
    expect(muted.buttons[0]!.label).toBe('UNMUTE');
    muted.buttons[0]!.run();
    expect(studio.unmuteOutput).toHaveBeenCalledOnce();
    expect(studio.setOutputDevice).not.toHaveBeenCalled();
    const check = settings.binding('audio.sound_check')!;
    expect(check.status!()).toBe('Interface');
    check.run!();
    expect(studio.testSound).toHaveBeenCalledOnce();
    check.prompt!()!.buttons.find((b) => b.label === 'NO')!.run();
    expect(check.prompt!()?.text).toBe('Unmute the output');
    store.audioOutput = { ...output, missing: true };
    const missing = prompt()!;
    expect(missing.buttons[0]!.label).toBe('USE DEFAULT');
    missing.buttons[0]!.run();
    expect(studio.setOutputDevice).toHaveBeenCalledExactlyOnceWith(null);
    expect(settings.kept('audio.output')).toBeNull();
    expect(store.soundCheck).toBe('idle');
  });

  it('reports a monitoring error and keeps the bound readout on the live value', async () => {
    const { settings, studio, useSetting } = await install();
    const error = new Error('device disconnected');
    studio.setMonitoring.mockImplementation(() => { throw error; });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    settings.set('audio.monitoring', true);
    expect(warn).toHaveBeenCalledWith('[wubl] settings: could not apply', error);
    expect(useSetting('audio.monitoring')).toBe(false);
  });

  it('offers both built-in and custom cost units once without changing other limits', async () => {
    const { settings, store } = await install();
    const id = 'sound.max_cost_per_request';
    const projectLimit = settings.get('sound.max_cost_per_project');
    settings.set(id, { USD: 1, EUR: 0.75 });
    const options = await settings.binding(id)!.options!();
    expect(options.map((o) => o.id)).toEqual(['USD', 'credits', 'EUR']);
    expect(store.sound.settings.max_cost_per_request).toEqual({ USD: 1, EUR: 0.75 });
    expect(settings.get('sound.max_cost_per_project')).toEqual(projectLimit);
  });

  it('forgets every user layout while leaving built-in layouts selectable', async () => {
    const { settings, store, setShellHooks } = await install();
    const resetPanes = vi.fn();
    setShellHooks({ resetPanes });
    const flash = vi.spyOn(store, 'flash').mockImplementation(() => undefined);
    store.savePreset('takes');
    store.savePreset('review');
    const saved = settings.binding('layout.saved_layouts')!;
    settings.binding('layout.pane_sizes')!.run!();
    expect(resetPanes).toHaveBeenCalledOnce();
    expect(saved.status!()).toBe('2 saved');
    saved.run!();
    expect(saved.status!()).toBe('none saved');
    expect(flash).toHaveBeenCalledWith('saved layouts forgotten');
    store.usePreset('MIX');
    expect(store.preset).toBe('MIX');
  });
});

describe('stored preference formats', () => {
  it('clears entire legacy keys but only the selected entry of a shared settings object', () => {
    const kv = memoryKV({ [SETTINGS_KEY]: JSON.stringify({ 'keys.octave': 5 }) });
    for (const [slot, value] of [[json('prefs'), { count: 2 }], [raw('zoom', Number), 3], [flag('skip', true), false]] as const) {
      slot.write(kv, value);
      expect(slot.read(kv)).toEqual(value);
      slot.clear(kv);
      expect(kv.getItem(slot.key)).toBeNull();
      expect(slot.read(kv)).toBeUndefined();
    }
    const input = field(SETTINGS_KEY, 'audio.input');
    input.write(kv, 'usb');
    input.clear(kv);
    expect(json(SETTINGS_KEY).read(kv)).toEqual({ 'keys.octave': 5 });
  });

  it('preserves a text label at its exact limit and refuses overflow or coercion', () => {
    const registry = new SettingsRegistry().register(defineSection({
      id: 'track', title: 'Track', order: 0, help: 'Track defaults',
      settings: { name: text({ label: 'Name', help: 'Track name', default: '', max: 8 }) },
    }));
    const name = registry.get('track.name')!;
    expect(validate(name, 'Bass bus')).toBe('Bass bus');
    expect(() => validate(name, 'Bass bus 2')).toThrow(/at most 8 characters/);
    expect(() => validate(name, 7)).toThrow(/track.name must be text/);
  });
});
