import { expect, it } from 'vitest';
import { definition } from '../src/device.ts';

const segmentFrames = 1024;
const modelSequence = [0, 1, 2, 0];

function renderModelChanges(sampleRate: number, chunks: readonly number[]) {
  const processor = definition.create({ sampleRate, blockFrames: segmentFrames, samples: new Map() });
  // Shared hammer noise advances in voice order, so its stream intentionally
  // depends on where a render is split. Compare the oscillator and envelope here.
  processor.param?.('hammer', 0);
  processor.param?.('rate', 20);
  processor.param?.('release', 20);
  const output = new Float32Array(segmentFrames * modelSequence.length * 2);
  for (let note = 48; note < 58; note++) processor.noteOn?.(note, 0.75);
  let frame = 0;
  for (const [i, model] of modelSequence.entries()) {
    processor.param?.('model', model);
    processor.param?.('tone', 45 + i * 10);
    processor.noteOn?.(72 + i, 0.8); // Steal the oldest voice on each transition.
    processor.noteOff?.(72 + i - 1);
    for (const frames of chunks) {
      processor.render(output, frame, frames, { sampleRate, frame, bpm: 120, playing: true, input: null, sidechain: null });
      frame += frames;
    }
  }
  return output;
}

it.each([44100, 48000, 96000])('keeps exact oscillator and envelope state across Keys render spans at %d Hz', (sampleRate) => {
  const whole = renderModelChanges(sampleRate, [segmentFrames]);
  const split = renderModelChanges(sampleRate, [17, 143, 521, 343]);
  expect(whole.some(sample => Math.abs(sample) > 0.05)).toBe(true);
  expect(new Uint32Array(split.buffer)).toEqual(new Uint32Array(whole.buffer));
});

it.each([[44100, 0], [48000, 1], [96000, 2]])('latches release and detune at each strike at %d Hz, model %d', (sampleRate, model) => {
  const processors = Array.from({ length: 3 }, () => definition.create({ sampleRate, blockFrames: segmentFrames, samples: new Map() }));
  const edit = (index: number) => {
    processors[index]!.param?.('release', 45);
    processors[index]!.param?.('detune', 20);
  };
  const render = (frame: number) => processors.map(processor => {
    const output = new Float32Array(segmentFrames * 2);
    processor.render(output, 0, segmentFrames, { sampleRate, frame, bpm: 120, playing: true, input: null, sidechain: null });
    return new Uint32Array(output.buffer);
  });
  for (const processor of processors) {
    processor.param?.('model', model);
    processor.noteOn?.(60, 0.8);
  }
  render(0);
  edit(0);
  for (const processor of processors) processor.noteOff?.(60);
  const held = render(segmentFrames);
  expect(held[0]).toEqual(held[2]);

  edit(1);
  for (const processor of processors) processor.noteOn?.(64, 0.75);
  const struck = render(segmentFrames * 2);
  expect(struck[0]).toEqual(struck[1]);
  expect(struck[0]).not.toEqual(struck[2]);
  for (const processor of processors) processor.noteOff?.(64);
  const released = render(segmentFrames * 3);
  expect(released[0]).toEqual(released[1]);
});
