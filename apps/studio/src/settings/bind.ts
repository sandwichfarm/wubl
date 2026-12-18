/**
 * Attach the running studio to the declared settings: which live value each one is, how to change it, and what
 * its links and actions open. Called once at startup (main.ts); the window and the agent tool only ever talk to
 * `settings`, never to these owners directly.
 */
import type { Store, RightView } from '../state.svelte.ts';
import { agentPanel } from '../agent/state.svelte.ts';
import type { View } from '../agent/state.svelte.ts';
import { openPush, setMidiLearn } from '../ui/midi-ui.svelte.ts';
import type { SoundSettings } from '../sound/policy.ts';
import { inputLabel, readOutput, unheard } from '../audio/output.ts';
import { settings, watchBound } from './live.svelte.ts';
import type { Value } from './types.ts';

/** What only the app shell can do (App.svelte hands these in once it is mounted). */
export interface ShellHooks { resetPanes(): void }
let shell: ShellHooks | null = null;
export function setShellHooks(h: ShellHooks): void { shell = h; }

let installed = false;

export function installSettings(store: Store): void {
  if (installed) return;
  installed = true;
  const panel = agentPanel(store);
  const showRight = (view: RightView): void => store.setLayout((l) => ({ ...l, right: { open: true, view } }));
  const showAgent = (view: View): void => { showRight('agent'); panel.view = view; };
  const quiet = (f: () => void): void => { try { f(); } catch (e) { console.warn('[wubl] settings: could not apply', e); } };

  // ---- audio & recording
  settings.bind('audio.input', {
    read: () => store.studio.inputDevice,
    write: (v) => store.studio.setInputDevice(v as string | null),
    // Arming asks for this exact device: an interface unplugged since would make arming fail, so check first.
    restore: false,
    available: () => store.studio.audio.pickInput,
    async options() {
      return (await store.studio.soundDevices()).inputs.map((d) => ({ id: d.id, label: inputLabel(d) }));
    },
  });
  settings.bind('audio.output', {
    read: () => store.studio.outputDevice,
    write: (v) => { store.soundCheck = 'idle'; return store.studio.setOutputDevice(v as string | null); },
    prompt: () => {
      const { alert, fix } = readOutput(store.audioOutput);
      if (!alert) return null;
      const button = fix === 'unmute' ? { label: 'UNMUTE', run: () => void store.studio.unmuteOutput() } : { label: 'USE DEFAULT', run: () => { settings.set('audio.output', null); } };
      return { text: alert, alert: true, buttons: fix ? [button] : [] };
    },
    // Handed to the engine as it starts (below): it falls back to the default by itself when the device is gone.
    restore: false,
    available: () => store.studio.audio.pickOutput,
    options: async () => (await store.studio.soundDevices()).outputs.map((d) => ({ id: d.id, label: d.name })),
  });
  const keptOutput = settings.kept('audio.output');
  if (typeof keptOutput === 'string') store.studio.outputDevice = keptOutput;
  settings.bind('audio.sound_check', {
    run: () => { store.soundCheck = 'asked'; void store.studio.testSound(); },
    status: () => readOutput(store.audioOutput).line,
    prompt: () => store.soundCheck === 'asked' ? { text: 'Heard it?', buttons: [{ label: 'YES', run: () => { store.soundCheck = 'idle'; } }, { label: 'NO', run: () => { store.soundCheck = 'unheard'; } }] }
      : store.soundCheck === 'unheard' ? { text: unheard(store.audioOutput), buttons: [] } : null,
  });
  settings.bind('audio.monitoring', {
    read: () => store.studio.monitoring,
    write: (v) => quiet(() => store.studio.setMonitoring(v as boolean)),
    available: () => !!store.studio.audio.canMonitor,
  });
  settings.bind('audio.count_in', {
    read: () => store.recordSetup.countIn,
    write: (v) => { store.recordSetup = { ...store.recordSetup, countIn: v as number }; },
  });
  settings.bind('audio.metronome', { read: () => store.metronome, write: (v) => store.setMetronome(v as boolean) });
  settings.bind('audio.horizon', {
    // store.horizon is the Svelte state that moves with the lock; the lock itself lives in the audio engine.
    read: () => { void store.horizon; return store.studio.horizonLock; },
    write: (v) => store.setHorizonLock(v as number | null),
  });

  // ---- keys & MIDI
  settings.bind('keys.octave', { read: () => store.octave, write: (v) => store.setOctave(v as number) });
  settings.bind('keys.velocity', { read: () => store.velocity, write: (v) => store.setVelocity(v as number) });
  settings.bind('keys.midi_learn', { run: () => setMidiLearn(true), status: () => `${store.midiInputs} MIDI input${store.midiInputs === 1 ? '' : 's'}` });
  settings.bind('keys.push', { run: openPush, status: () => store.pushView.pair?.input.name ?? '' });

  // ---- layout
  settings.bind('layout.pane_sizes', { run: () => shell?.resetPanes() });
  settings.bind('layout.saved_layouts', {
    run: () => { for (const name of Object.keys(store.userPresets)) store.deletePreset(name); store.flash('saved layouts forgotten'); },
    status: () => { const n = Object.keys(store.userPresets).length; return n ? `${n} saved` : 'none saved'; },
  });

  // ---- agent
  settings.bind('agent.mode', { read: () => store.agentMode, write: (v) => store.setAgentMode(v as typeof store.agentMode) });
  settings.bind('agent.budget', { read: () => panel.budget, write: (v) => panel.setBudget(v as typeof panel.budget) });
  settings.bind('agent.team_max', { read: () => panel.team.max, write: (v) => panel.setTeam({ max: v as number }) });
  settings.bind('agent.team_mode', { read: () => panel.team.mode, write: (v) => panel.setTeam({ mode: v as 'own' | 'read' }) });
  settings.bind('agent.keys', { run: () => showAgent('keys'), status: () => (panel.vaultMode === 'keystore' ? (panel.vaultState === 'unlocked' ? 'system keystore' : 'unavailable') : panel.vaultState === 'off' ? (panel.skipVault ? 'skipped' : 'not set up') : panel.vaultState) });
  settings.bind('agent.connections', { run: () => showAgent('connections'), status: () => `${panel.connections.length} connection${panel.connections.length === 1 ? '' : 's'}` });

  // ---- connect
  // agentPanel(store).restore() turns these back on at startup (main.ts): not restored here as well.
  settings.bind('connect.webmcp', { read: () => panel.webMcp, write: (v) => panel.toggleWebMcp(v as boolean), available: () => panel.webMcpAvailable, restore: false });
  settings.bind('connect.mcp', { read: () => panel.mcp !== null, write: (v) => panel.toggleMcp(v as boolean), available: () => panel.desktop, restore: false });

  // ---- sound: each setting is one field of the policy SoundWork keeps (and saves to the same key)
  const sw = store.sound;
  for (const s of settings.registry.settingsOf(settings.registry.section('sound')!)) {
    if (s.def.kind === 'link') { settings.bind(s.id, { run: () => showRight('samples'), status: () => `${Object.values(sw.settings.enabled).filter(Boolean).length} on` }); continue; }
    const k = s.name as keyof SoundSettings;
    settings.bind(s.id, {
      read: () => sw.settings[k] as Value,
      write: (v) => sw.setSettings({ [k]: v } as Partial<SoundSettings>),
      ...(s.def.kind === 'amounts' ? { options: () => [...new Set(['USD', 'credits', ...Object.keys(sw.settings[k] as object)])].map((u) => ({ id: u, label: u })) } : {}),
    });
  }

  watchBound();

  // The kept input goes back only while it is still connected; otherwise the default, and the kept one is forgotten.
  const input = settings.kept('audio.input');
  if (typeof input === 'string' && store.studio.audio.pickInput) {
    void Promise.resolve(settings.binding('audio.input')?.options?.() ?? []).then((list) => {
      if (list.some((d) => d.id === input)) void store.studio.setInputDevice(input);
      else settings.reset('audio.input');
    });
  }
}
