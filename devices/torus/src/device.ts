import type { FlowFullscreenInput, FlowMotionInput } from '@wubl/device/flow';
import { type DeviceDefinition } from '@wubl/device';
import { type TorusSnapshot, validTorusCommand } from './performance.ts';
import { VOICE_PROFILES, SPATIAL_MODES } from './instrument/audio.ts';
import { DEFAULT_A4_HZ, MIN_A4_HZ, MAX_A4_HZ, midiToHz } from './instrument/theory.ts';
import { INSTRUMENTS } from './instrument/types.ts';
import { waves, sample, TABLE } from './waves.ts';
import { TorusPlayer } from './player.ts';
import { StageAudio } from './live.ts';

// One device per sandbox. The stage lives across configure (including WAV export).
export const stage = new StageAudio();
export const session: {
  saved?: string;
  restore?: string;
  player?: TorusPlayer;
  capture?: () => TorusSnapshot;
  fullscreen: FlowFullscreenInput;
  receiveFullscreen?: (input: FlowFullscreenInput) => void;
  receiveMotion?: (input: FlowMotionInput) => void;
  receiveParam?: (id: string, value: number) => void;
  recording?: boolean;
  offline?: boolean;
} = { fullscreen: { type: 'fullscreen', active: false, available: false } };

const stageState = {
  getState: () => session.saved,
  setState(state: unknown) {
    if (typeof state === 'string' && state !== session.saved) {
      session.restore = session.saved = state;
    }
  },
};

export const definition: DeviceDefinition = {
  name: 'torus',
  role: 'instrument',
  color: '#3dfff2',
  surface: { w: 1180, h: 740 },
  params: [
    { id: 'voice', name: 'VOICE', min: 0, max: INSTRUMENTS.length - 1, default: 0, options: INSTRUMENTS.map((s) => s.toUpperCase()) },
    { id: 'a4', name: 'A4', min: MIN_A4_HZ, max: MAX_A4_HZ, default: DEFAULT_A4_HZ, step: 0.1, unit: 'Hz' },
    { id: 'grid', name: 'GRID', min: 4, max: 36, default: 6, step: 1 },
    { id: 'chord', name: 'CHORD', min: 1, max: 3, default: 1, step: 1 },
    { id: 'space', name: 'SPATIAL', min: 0, max: 2, default: 0, options: SPATIAL_MODES.map((s) => s.toUpperCase()) },
    ...['low', 'mid', 'high'].map((band) => ({
      id: band + 'Gain', name: band.toUpperCase(), min: -12, max: 12, default: 0, step: 0.1, unit: 'dB',
    })),
  ],
  pages: [
    { name: 'TORUS', params: ['voice', 'a4', 'grid', 'chord'] },
    { name: 'SOUND', params: ['space', 'lowGain', 'midGain', 'highGain'] },
  ],
  create({ sampleRate }) {
    const player = session.player = new TorusPlayer(sampleRate);
    const voices = Array.from({ length: 16 }, () => ({
      note: -1, index: 0, phase: 0, phaseB: 0, gain: 0, target: 0, rate: 0, ratio: 1, step: 0,
    }));
    let index = 0;
    let a4 = DEFAULT_A4_HZ;
    const release = 1 - Math.exp(-1 / (0.055 * sampleRate));
    const tune = (v: typeof voices[number]) => {
      const p = VOICE_PROFILES[INSTRUMENTS[v.index]!];
      v.step = Math.max(20, midiToHz(v.note, a4) * (p.octave ?? 1)) * TABLE / sampleRate;
    };
    return {
      dispose() { player.stop(); },
      data(command) {
        if (!validTorusCommand(command)) return;
        if (command.action === 'begin' || command.action === 'stop') stage.panic();
        player.command(command);
      },
      ...stageState,
      param(id, value) {
        session.receiveParam?.(id, value);
        if (id === 'voice') index = Math.max(0, Math.min(INSTRUMENTS.length - 1, Math.round(value)));
        if (id === 'a4') {
          a4 = value;
          for (const v of voices) if (v.note >= 0) tune(v);
        }
      },
      noteOn(note, vel) {
        const v = voices.find((v) => v.note === note) ?? voices.find((v) => v.note < 0)
          ?? voices.reduce((a, b) => a.gain < b.gain ? a : b);
        const p = VOICE_PROFILES[INSTRUMENTS[index]!];
        v.note = note;
        v.index = index;
        v.phase = v.phaseB = 0;
        v.gain = 0;
        v.target = vel * p.gain * (p.detuneCents ? Math.SQRT1_2 : 1);
        v.rate = 1 - Math.exp(-1 / ((p.attack ?? 0.045) * sampleRate));
        v.ratio = 2 ** ((p.detuneCents ?? 0) / 1200);
        tune(v);
      },
      noteOff(note) {
        for (const v of voices) if (v.note === note) {
          v.target = 0;
          v.rate = release;
        }
      },
      panic() {
        for (const v of voices) v.note = -1;
        stage.panic();
        player.stop();
      },
      render(out, offset, frames, ctx) {
        for (const v of voices) {
          if (v.note < 0) continue;
          const table = waves[v.index]!;
          for (let i = offset; i < offset + frames; i++) {
            v.gain += (v.target - v.gain) * v.rate;
            v.phase = (v.phase + v.step / v.ratio) % TABLE;
            let x = sample(table, v.phase);
            if (v.ratio !== 1) {
              v.phaseB = (v.phaseB + v.step * v.ratio) % TABLE;
              x += sample(table, v.phaseB);
            }
            out[2 * i] = out[2 * i + 1] = out[2 * i]! + x * v.gain;
          }
          if (v.target === 0 && v.gain < 1e-6) v.note = -1;
        }
        session.offline = ctx.offline;
        session.recording = ctx.recording;
        if (player.active && !ctx.playing) player.stop();
        if (player.active) player.render(out, offset, frames);
        else if (!ctx.offline) stage.mix(out, offset, frames);
      },
    };
  },
};
