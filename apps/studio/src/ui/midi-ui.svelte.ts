import { midiMap } from '../midi-map.ts';

/** Whether the MIDI LEARN panel is open (header chip, finder), and a counter that ticks when the mappings change. */
export const midiUi = $state({ open: false, rev: 0 });
midiMap.subscribe(() => { midiUi.rev++; });

export function setMidiLearn(open: boolean): void {
  midiUi.open = open;
  midiMap.setLearning(open);
}
