import { clear, type Screen } from '../kit.ts';
import { drawDPanel } from './_dpanel.ts';

/** dbox: the dsynth panel for drums, with a mini keyboard under the MODE dial. */
export const screen: Screen = {
  id: 'dbox', title: 'dbox', kind: 'drum',
  labels: ['pitch', 'waveform', 'envelope', 'cross modulation'],
  draw(g, s) {
    clear(g);
    drawDPanel(g, s, 'dbox');
  },
};
