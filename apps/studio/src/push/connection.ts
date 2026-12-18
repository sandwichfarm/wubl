import type { Store } from '../state.svelte.ts';
import type { BundledDevice } from '../generated/devices.ts';
import { compatible, MidiPorts, reservedBy, type PushPort } from './ports.ts';
import {
  blankFrame, decodePushBrightness, decodePushFirmware, decodePushMode, pushBrightness,
  pushFeedback, pushInquiry, pushMode, pushNames, type PushFrame, type PushModel,
  decodePush3PadMode, push3PadMode, type PadMode,
} from './protocol.ts';
import { PushScreen, requestPushDisplay, type PushDisplay } from './display.ts';
import { PushSurface, type PushCommand } from './surface.ts';

interface Pair { input: PushPort; output: PushPort }
export interface PushView {
  phase: 'idle' | 'scanning' | 'ready' | 'opening' | 'waiting' | 'active' | 'failed';
  inputs: PushPort[];
  outputs: PushPort[];
  sysex: boolean;
  firmware: string | null;
  padMode: PadMode | 'checking' | null;
  pair: Pair | null;
  model: PushModel | null;
  frame: PushFrame | null;
  display: 'off' | 'opening' | 'on';
  message: string;
}

export function idlePush(): PushView {
  return { phase: 'idle', inputs: [], outputs: [], sysex: false, firmware: null, padMode: null, pair: null, model: null, frame: null, display: 'off', message: '' };
}

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

/** One session at a time. Scanning never writes to a port. Only a musician's explicit
 * pairing can claim it, and only those same two IDs can reconnect after a cable loss. */
export class PushConnection {
  readonly screen = new PushScreen();
  onCommand?: (action: PushCommand) => void;
  private ports: MidiPorts;
  private view = idlePush();
  private surface: PushSurface | null = null;
  private hardware: { input: MIDIInput; output: MIDIOutput } | null = null;
  private display: PushDisplay | null = null;
  private reply?: (data?: Uint8Array) => boolean;
  private litDisplay = false;
  private changedMode = false;
  private restorePads?: PadMode;
  private refresh?: ReturnType<typeof setInterval>;
  private revision = 0;
  private reserved = false;
  private lastFrame = '';

  constructor(private store: Store, private catalog: readonly BundledDevice[], private publish: (view: PushView) => void) {
    this.ports = new MidiPorts(store, store.studio.audio.native,
      (input, data) => this.receive(input, data),
      (inputs, outputs, count) => {
        store.webMidiInputs = count;
        this.update({ inputs, outputs, sysex: this.ports.access?.sysexEnabled === true });
        this.reconcile();
      });
  }

  private update(patch: Partial<PushView>): void {
    this.view = { ...this.view, ...patch };
    this.publish(this.view);
  }

  /** As before, ordinary keyboards need no SysEx grant. Desktop keyboards stay native. */
  async start(): Promise<void> {
    if (this.store.studio.audio.native || !navigator.requestMIDIAccess) return;
    try {
      const access = await navigator.requestMIDIAccess();
      if (!this.ports.access) this.ports.use(access);
    } catch { /* Permission is optional. The Push panel lets the musician retry. */ }
  }

  async scan(): Promise<void> {
    if (this.view.model || this.view.phase === 'scanning') return;
    const revision = ++this.revision;
    this.update({ phase: 'scanning', message: '' });
    try {
      if (!navigator.requestMIDIAccess) throw new Error('Web MIDI is unavailable. Try Chrome over HTTPS or use the virtual pads.');
      if (this.store.studio.audio.native && !this.reserved) {
        const bridge = window.wublAudio;
        if (!bridge?.reservePush) throw new Error('Update the desktop app to connect a Push.');
        this.reserved = true;
        await bridge.reservePush(true);
        if (revision !== this.revision) return;
      }
      let access = this.ports.access;
      if (!access?.sysexEnabled) {
        try { access = await navigator.requestMIDIAccess({ sysex: true }); }
        catch {
          if (revision !== this.revision) return;
          access ??= await navigator.requestMIDIAccess();
        }
      }
      if (revision !== this.revision) return;
      this.ports.use(access);
      this.update({ phase: 'ready', message: access.sysexEnabled ? '' : 'MIDI only. Allow SysEx to switch ports or write the Push 1 screen.' });
    } catch (e) {
      if (revision !== this.revision) return;
      this.disconnect();
      this.update({ message: 'Could not open MIDI. ' + errorText(e) });
    }
  }

  connect(inputId: string, outputId: string): void {
    if (this.view.phase !== 'ready') return;
    const input = this.view.inputs.find(p => p.id === inputId);
    const output = this.view.outputs.find(p => p.id === outputId);
    if (!input || !output || !compatible(input, output)) return;
    this.ports.reserve(input);
    this.update({ pair: { input, output }, model: input.model, phase: 'waiting', message: '' });
    this.reconcile();
  }

  virtual(model: PushModel): void {
    this.disconnect();
    this.update({ model });
    this.activate(model);
  }

  /** An output disappearing must not turn the still-connected input into a keyboard. */
  private reconcile(): void {
    const { pair, inputs, outputs, phase } = this.view;
    if (!pair) return;
    const same = (p: PushPort, chosen: PushPort) => p.id === chosen.id && compatible(p, chosen);
    const input = inputs.some(p => same(p, pair.input)) && this.ports.access?.inputs.get(pair.input.id);
    const output = outputs.some(p => same(p, pair.output)) && this.ports.access?.outputs.get(pair.output.id);
    if (this.hardware && (input !== this.hardware.input || output !== this.hardware.output)) {
      this.stop();
      this.update({ phase: 'waiting', firmware: null, padMode: null, frame: null, display: 'off', message: '' });
    }
    if (!input || !output || this.hardware || phase === 'failed') return;
    this.hardware = { input, output };
    this.update({ phase: 'opening' });
    const revision = ++this.revision;
    void Promise.all([input.open(), output.open()]).then(async () => {
      if (revision !== this.revision) return;
      if (this.view.sysex) {
        const { model, port } = pair.input;
        const mode = pushMode(model, port);
        if (model !== 'push1') {
          // Unlike a mode reply, identity arrives only on the queried endpoint.
          const firmware = await this.ask(output, pushInquiry(model), data =>
            data[0] === 0xf0 && data[1] === 0x7e && data[3] === 6 && data[4] === 2
              ? decodePushFirmware(data, model) ?? '' : null);
          if (revision !== this.revision) return;
          const ambiguous = [inputs, outputs].some(list => list.filter(p => compatible(pair.input, p)).length > 1);
          if (firmware === '' || (!firmware && ambiguous)) throw new Error('Could not verify the ' + pushNames[model] + ' pair. Check both ports and retry.');
          this.update({ firmware });
          this.changedMode = port === 'user';
          const ack = await this.ask(output, mode, data => decodePushMode(model, data));
          if (revision !== this.revision) return;
          if (ack && ack !== port) {
            this.fail(new Error('Push reported a different port. Check the pair and reconnect.'), false);
            return;
          }
          if (model === 'push3') {
            const padMode = await this.ask(output, push3PadMode(), decodePush3PadMode);
            if (revision !== this.revision) return;
            this.update({ padMode });
          }
        } else {
          output.send(mode);
          this.changedMode = pair.input.port === 'user';
        }
      } else if (pair.input.port === 'user') {
        this.update({ message: 'MIDI only. If Push is in Live mode, choose the Live port or allow SysEx to switch.' });
      }
      this.activate(pair.input.model);
    }).catch(e => { if (revision === this.revision) this.fail(e); });
  }

  /** Only one SysEx request may be outstanding. Older firmware or a MIDI
   * bridge can drop replies. Never hold the session open awaiting one. */
  private ask<T>(output: MIDIOutput, request: number[], decode: (data: Uint8Array) => T | null): Promise<T | null> {
    return new Promise((resolve, reject) => {
      const finish = (data?: Uint8Array) => {
        const value = data ? decode(data) : null;
        if (data && value === null) return false;
        clearTimeout(timer);
        this.reply = undefined;
        resolve(value);
        return true;
      };
      const timer = setTimeout(finish, 300);
      this.reply = finish;
      try { output.send(request); }
      catch (e) { clearTimeout(timer); this.reply = undefined; reject(e); }
    });
  }

  private activate(model: PushModel): void {
    this.surface = new PushSurface(this.store, model, this.catalog, action => this.onCommand?.(action));
    this.update({ phase: 'active' });
    // Read Wubl's authoritative state, including quantized launches and edits from other
    // views. The wire only sees deltas, and no timer runs without an active surface.
    this.refresh = setInterval(() => this.paint(), 1000 / 30);
    this.paint();
  }

  private paint(): void {
    const { model, frame: previous, sysex } = this.view;
    if (!this.surface || !model) return;
    try {
      if (this.hardware && document.hidden) this.store.refreshTransport();
      const frame = this.surface.frame();
      const key = JSON.stringify(frame);
      if (key === this.lastFrame) return;
      this.lastFrame = key;
      const output = this.hardware?.output;
      if (output) for (const message of pushFeedback(model, frame, previous, sysex)) output.send(message);
      this.display?.update(frame);
      this.update({ frame });
    } catch (e) { this.fail(e); }
  }

  private receive(input: MIDIInput, data: Uint8Array): boolean {
    const pair = this.view.pair;
    if (!pair || !reservedBy(input, pair.input)) return false;
    if (input !== this.hardware?.input || this.reply?.(data)) return true;
    const mode = decodePushMode(pair.input.model, data);
    if (mode && mode !== pair.input.port) {
      // Another host may have taken control. Do not overwrite its LEDs or port selection.
      this.fail(new Error('The controller changed ports. Close other controller apps and reconnect.'), false);
    } else this.surface?.handle(data);
    return true;
  }

  /** The on-screen controls generate MIDI too, including button and note releases. */
  handle(data: ArrayLike<number>): void {
    if (!this.surface) return;
    this.surface.handle(data, 'panel');
  }

  release(): void { this.surface?.release(); }
  cancelButton(cc: number): void { this.surface?.cancelButton(cc); }

  /** Only offer a temporary change when the unit reported its original mode. */
  async enableMpe(): Promise<void> {
    const { padMode, model, display } = this.view;
    if (!this.hardware || !this.surface || model !== 'push3' || display === 'opening' ||
        (padMode !== 'channel' && padMode !== 'poly')) return;
    const { output } = this.hardware, revision = this.revision;
    try {
      this.surface.release();
      output.send(push3PadMode('mpe'));
      this.restorePads = padMode;
      this.update({ padMode: 'checking', message: '' });
      // 1E has no acknowledgement. An immediate 1F query can read stale data.
      await new Promise(resolve => setTimeout(resolve, 100));
      if (revision !== this.revision) return;
      const actual = await this.ask(output, push3PadMode(), decodePush3PadMode);
      if (revision !== this.revision) return;
      this.update({ padMode: actual, message: actual === 'mpe' ? '' : 'Could not confirm MPE. Check the pad mode on Push.' });
    } catch (e) {
      if (revision === this.revision) this.update({ padMode: this.restorePads ? null : padMode, message: 'Could not enable MPE. ' + errorText(e) });
    }
  }

  async enableDisplay(): Promise<void> {
    const { model } = this.view;
    if (!this.hardware || !this.surface || !model || model === 'push1' || this.view.display !== 'off' || this.view.padMode === 'checking') return;
    this.update({ display: 'opening', message: '' });
    const revision = this.revision;
    const failed = (e: unknown) => {
      if (revision !== this.revision) return;
      this.closeDisplay();
      this.update({ display: 'off', message: 'Display unavailable. MIDI stays connected. ' + errorText(e) });
    };
    try {
      const display = await requestPushDisplay(failed, this.screen, model);
      if (revision !== this.revision) { await display.close(); return; }
      this.display = display;
      if (this.view.frame) display.update(this.view.frame);
      if (this.view.sysex) {
        const { output } = this.hardware;
        const brightness = await this.ask(output, pushBrightness(), decodePushBrightness);
        // Leave an existing preference alone. A dark display needs a temporary backlight.
        if (revision === this.revision && this.display === display && brightness === 0) {
          output.send(pushBrightness(100));
          this.litDisplay = true;
        }
      }
      if (revision === this.revision && this.display === display) this.update({ display: 'on' });
    } catch (e) { failed(e); }
  }

  private closeDisplay(restore = true): void {
    if (this.display && this.view.display === 'opening') this.reply?.();
    void this.display?.close().catch(() => {});
    this.display = null;
    if (this.litDisplay && restore) {
      try { this.hardware?.output.send(pushBrightness(0)); } catch { /* Disconnected. */ }
    }
    this.litDisplay = false;
  }

  private fail(e: unknown, clear = true): void {
    this.stop(clear);
    this.update({ phase: 'failed', display: 'off', frame: null, message: 'Push stopped. ' + errorText(e) });
  }

  private stop(clear = true): void {
    this.revision++;
    this.reply?.();
    clearInterval(this.refresh);
    this.lastFrame = '';
    this.surface?.release();
    this.surface = null;
    this.closeDisplay(clear);
    const { model, frame, sysex } = this.view;
    const output = this.hardware?.output;
    this.hardware = null;
    const restoreLive = this.changedMode;
    this.changedMode = false;
    const pads = this.restorePads;
    this.restorePads = undefined;
    if (!output) return;
    if (clear && model && output.state === 'connected') {
      try {
        if (frame) for (const message of pushFeedback(model, blankFrame(), frame, sysex)) output.send(message);
      } catch { /* The cable or device may already be gone. */ }
      if (pads) try { output.send(push3PadMode(pads)); } catch { /* Disconnected. */ }
      if (restoreLive) try { output.send(pushMode(model, 'live')); } catch { /* Disconnected. */ }
    }
    void output.close().catch(() => {});
  }

  disconnect(): void {
    this.stop();
    this.update(idlePush());
    if (this.reserved) {
      this.reserved = false;
      this.ports.use(null);
      void window.wublAudio?.reservePush?.(false).catch(e => this.store.flash('MIDI handoff failed. ' + errorText(e)));
    }
  }

  /** Hiding a paired controller's window leaves it running. */
  hide(): void {
    if (!this.view.pair) this.disconnect();
  }
}
