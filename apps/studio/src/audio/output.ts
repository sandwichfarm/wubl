/**
 * Where the sound goes, in words: the device, what the system does to it, and why there may be nothing to hear. The
 * desktop engine reports all of it (apps/desktop/audio/src/device.rs, Info); a browser knows only the device.
 */
export interface OutputInfo {
  /** The device's id; null: there is no output, and the engine runs on in silence. */
  readonly id: string | null;
  readonly name: string;
  readonly rate?: number;
  readonly channels?: number;
  readonly bluetooth?: boolean;
  /** The chosen device is not there (or would not open): this is the system default instead. */
  readonly missing?: boolean;
  /** The system's mute and volume (0..1) of the device, where it says (macOS). */
  readonly muted?: boolean | null;
  readonly volume?: number | null;
  /** A running app that can take other apps' sound (macOS). The system doesn't say whose it takes. */
  readonly capture?: string | null;
  readonly error?: string | null;
}
export interface SoundDevice { readonly id: string; readonly name: string; readonly bluetooth?: boolean; readonly default?: boolean }
export interface SoundDevices { readonly outputs: readonly SoundDevice[]; readonly inputs: readonly SoundDevice[] }

/** One thing to know, short enough for one line: a tag and a few words. `more` is the whole story, shown on hover. */
export interface Note { readonly tag: string; readonly text: string; readonly more: string; /** It surely cannot be heard, or not where you chose. */ readonly alert?: boolean }
/** `line`: where the sound goes. `alert`: a word for the status bar when it surely cannot be heard there. */
export interface OutputReading { readonly line: string; readonly alert: string | null; readonly notes: readonly Note[] }

export function readOutput(o: OutputInfo | null): OutputReading {
  if (!o) return { line: 'not started', alert: null, notes: [] };
  if (o.id === null) return { line: 'no output device', alert: 'NO OUTPUT', notes: [{ tag: 'NO OUTPUT', text: 'connect a device', more: `There is no sound output (${o.error ?? 'none found'}). wubl plays to one as soon as it is there.`, alert: true }] };
  const notes: Note[] = [];
  const silent = o.muted === true || o.volume === 0;
  if (o.missing) notes.push({ tag: 'MISSING', text: 'using the system default', more: `The chosen output is not available${o.error ? ` (${o.error})` : ''}, so wubl plays to the system default.`, alert: true });
  if (silent) notes.push({ tag: o.muted ? 'MUTED' : 'VOLUME 0', text: 'turn it up in the system', more: `${o.name} is ${o.muted ? 'muted' : 'at volume 0'} in the system.`, alert: true });
  if (o.capture) notes.push({ tag: 'CAPTURE', text: `${o.capture.split(' (')[0]} may be taking the sound`, more: `${o.capture} is running. If it captures wubl, the sound goes where that app sends it. If you hear nothing, remove wubl there or turn off "mute when capturing".` });
  if (o.bluetooth && o.channels === 1) notes.push({ tag: 'PHONE QUALITY', text: 'the headset mic is in use', more: 'Choose another record input for full quality.' });
  const parts = [o.name];
  if (o.rate) parts.push(`${+(o.rate / 1000).toFixed(1)} kHz`);
  if (o.channels && o.channels !== 2) parts.push(o.channels === 1 ? 'mono' : `${o.channels} ch`);
  if (typeof o.volume === 'number' && !silent) parts.push(`volume ${Math.round(o.volume * 100)}%`);
  return { line: parts.join(' · '), alert: silent ? 'OUTPUT MUTED' : o.missing ? 'OUTPUT MISSING' : null, notes };
}

/** An input's name in a list. Opening a Bluetooth headset's microphone drops its sound to phone quality, so say which is Bluetooth. */
export const inputLabel = (d: SoundDevice): string => (d.bluetooth ? `${d.name} (Bluetooth)` : d.name);
