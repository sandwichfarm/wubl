import { defineSection, link, number } from '../types.ts';

/** Playing notes from the computer keyboard and MIDI. */
export const KEYS = defineSection({
  id: 'keys', title: 'Keys & MIDI', order: 20,
  help: 'playing notes from the computer keyboard and controllers',
  settings: {
    octave: number({
      label: 'Keyboard octave', help: 'the octave the Z row plays', default: 4, min: 0, max: 8, integer: true,
      agent: 'write', context: 'OCT chip, [ ]',
    }),
    velocity: number({
      label: 'Keyboard velocity', help: 'how hard keyboard notes play (MIDI keys send their own)', default: 0.8, min: 0.05, max: 1, step: 0.01,
      agent: 'write', context: 'VEL chip, - =',
    }),
    midi_learn: link({ label: 'MIDI mappings', help: 'map a controller\'s knobs and pads to controls', button: 'MIDI LEARN', context: 'MIDI chip' }),
    push: link({ label: 'Ableton Push 1 / 2 / 3', help: 'connect a control surface or play the virtual pads', button: 'OPEN PUSH', context: 'MIDI chip' }),
  },
});
