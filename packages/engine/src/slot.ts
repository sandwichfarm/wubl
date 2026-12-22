// Stateless, zero-delay part of insert processing shared with the host worker.
import { SlotMode } from './generated/signal.js';
import { signalBlock } from './signal-block.ts';

/** An effect slot's mid/side mode. Absent means stereo. */
export type SlotMs = 'mid' | 'side';

function modeOf(ms: SlotMs | undefined): SlotMode {
  if (ms === 'mid') return SlotMode.Mid;
  return ms === 'side' ? SlotMode.Side : SlotMode.Stereo;
}

/** Send the selected component on both effect channels. Stereo retains the original object. */
export function slotInput(pcm: Float32Array, frames: number, ms: SlotMs | undefined): Float32Array {
  const mode = modeOf(ms);
  if (mode === SlotMode.Stereo) return pcm;
  const block = signalBlock(pcm, frames);
  block.kernel.encode(mode);
  return block.copy();
}

/** Retain the passthrough objects at either endpoint. Rust decodes and blends active slots. */
export function slotOutput(wet: Float32Array, dry: Float32Array, frames: number, ms: SlotMs | undefined, mix: number | undefined): Float32Array {
  const level = Number.isFinite(mix) ? mix! : 1;
  if (level <= 0) return dry;
  const mode = modeOf(ms);
  if (mode === SlotMode.Stereo && level >= 1) return wet;
  const block = signalBlock(wet, frames);
  block.input(dry);
  block.kernel.blend(mode, level);
  return block.copy();
}
