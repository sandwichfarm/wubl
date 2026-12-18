import { midiMap } from '../midi-map.ts';

/** Whether the MIDI LEARN panel is open (header chip, finder), and a counter that ticks when the mappings change. */
export const midiUi = $state({ open: false, push: false, rev: 0 });
midiMap.subscribe(() => { midiUi.rev++; });

export function setMidiLearn(open: boolean): void {
  if (open) midiUi.push = false;
  midiUi.open = open;
  midiMap.setLearning(open);
}

export function openPush(): void {
  setMidiLearn(false);
  midiUi.push = true;
}
