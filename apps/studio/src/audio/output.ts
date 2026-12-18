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

/**
 * `line`: where the sound goes. `alert`: a word for the status bar when it surely cannot be heard there. `fix`: what one
 * button can do about it. Nothing is said when nothing is surely wrong: a guess waits for the sound check (unheard).
 */
export interface OutputReading { readonly line: string; readonly alert: string | null; readonly fix: 'unmute' | 'default' | null }

export function readOutput(o: OutputInfo | null): OutputReading {
  if (!o) return { line: 'not started', alert: null, fix: null };
  if (o.id === null) return { line: 'no output device', alert: 'NO OUTPUT', fix: null };
  const parts = [o.name];
  if (o.rate) parts.push(`${+(o.rate / 1000).toFixed(1)} kHz`);
  if (o.channels && o.channels !== 2) parts.push(o.channels === 1 ? 'mono' : `${o.channels} ch`);
  if (typeof o.volume === 'number') parts.push(`volume ${Math.round(o.volume * 100)}%`);
  const line = parts.join(' · ');
  if (o.muted || o.volume === 0) return { line, alert: 'MUTED', fix: 'unmute' };
  if (o.missing) return { line, alert: 'MISSING', fix: 'default' };
  return { line, alert: null, fix: null };
}

/** The person did not hear the sound check: the one likeliest cause, as something to do. */
export function unheard(o: OutputInfo | null): string {
  if (!o || o.id === null) return 'Connect an output';
  if (o.muted || o.volume === 0) return 'Unmute the output';
  if (o.capture) return `${o.capture.split(' (')[0]} may be taking the sound: stop capturing wubl there`;
  if (typeof o.volume === 'number' && o.volume < 0.15) return 'Turn the system volume up';
  return 'Try another output';
}

/** An input's name in a list. Opening a Bluetooth headset's microphone drops its sound to phone quality, so say which is Bluetooth. */
export const inputLabel = (d: SoundDevice): string => (d.bluetooth ? `${d.name} (Bluetooth)` : d.name);
