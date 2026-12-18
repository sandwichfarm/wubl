import { action, choice, defineSection, device, toggle } from '../types.ts';

/** Recording and playback preferences. They used to reset on every reload; now they are kept. */
export const AUDIO = defineSection({
  id: 'audio', title: 'Audio & recording', order: 10,
  help: 'how takes start and what you hear while recording',
  settings: {
    output: device({
      label: 'Output', help: 'where wubl plays; SYSTEM DEFAULT follows the system when you change it there',
      default: null, none: 'SYSTEM DEFAULT', agent: 'read', context: 'status bar', keywords: ['speakers', 'headphones', 'headset', 'bluetooth', 'sound', 'device', 'silence'],
    }),
    sound_check: action({
      label: 'Sound check', help: 'four clicks straight to the output, past every track and the master',
      button: 'TEST SOUND', keywords: ['no sound', 'silence', 'mute', 'volume', 'loopback', 'output'],
    }),
    input: device({
      label: 'Record input', help: 'the input the RECORD view arms',
      default: null, none: 'DEFAULT', agent: 'read', context: 'RECORD view', keywords: ['microphone', 'mic', 'interface'],
    }),
    monitoring: toggle({
      label: 'Input monitoring', help: 'hear the input through the outputs while it is armed (use headphones)',
      default: false, labels: ['OFF', 'ON'], agent: 'read', context: 'RECORD view',
    }),
    count_in: choice({
      label: 'Count-in', help: 'bars the metronome clicks before a take that starts with the song',
      options: [0, 1, 2, 4], labels: { 0: 'OFF', 1: '1 BAR', 2: '2 BARS', 4: '4 BARS' }, default: 1, agent: 'write', context: 'RECORD view',
    }),
    metronome: toggle({
      label: 'Metronome', help: 'click on every beat while playing; kept as you leave it',
      default: false, labels: ['OFF', 'ON'], agent: 'write', context: '♩ CLICK button', keywords: ['click'],
    }),
    horizon: choice({
      label: 'Audio horizon', help: 'how far ahead modules render: AUTO adapts to load, SAFE never drops out, TIGHT answers fastest',
      options: [null, 150, 20], labels: { null: 'AUTO', 150: 'SAFE 150 ms', 20: 'TIGHT 20 ms' }, default: null, agent: 'write', context: 'status bar HORIZON',
      keywords: ['latency', 'buffer', 'xrun', 'dropout'],
    }),
  },
});
