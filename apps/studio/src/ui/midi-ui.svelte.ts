import { midiMap } from '../midi-map.ts';

/** Whether the MIDI LEARN and Push panels are open (header chip, finder), whether Push shows in 3D, and a counter that ticks when the mappings change. */
export const midiUi = $state({ open: false, push: false, push3d: false, rev: 0 });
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
