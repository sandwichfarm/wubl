import { clear, type Screen } from '../kit.ts';
import { drawDPanel } from './_dpanel.ts';

/** dsynth: dual oscillator panel with a mini scope; shift turns the page to osc 2 + filter. */
export const screen: Screen = {
  id: 'dsynth', title: 'dsynth', kind: 'synth',
  labels: ['env crossfader', 'waveform', 'envelope', 'cross modulation'],
  draw(g, s) {
    clear(g);
    drawDPanel(g, s, 'dsynth');
  },
};
