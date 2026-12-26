import { compareModules, type Comparison } from './compare.ts';
import { play, sine, SR, type Opener } from './driver.ts';

/** Use the same pause for a musician's A/B and an agent's attached comparison. */
export function comparisonAudio({ a, b }: Comparison['audio']): Float32Array {
  const offset = a.length + Math.round(0.4 * SR) * 2;
  const pcm = new Float32Array(offset + b.length);
  pcm.set(a);
  pcm.set(b, offset);
  return pcm;
}

async function example(open: Opener) {
  const driver = await open();
  try {
    const frames = SR;
    const played = await play(driver, driver.hello.role === 'effect'
      ? { frames, input: sine(frames, 220, 0.25, 0, SR * 0.6) }
      : { frames, events: [{ kind: 'on', t: 0, note: 60, vel: 0.7 }, { kind: 'off', t: SR * 0.6, note: 60 }] });
    return played.pcm;
  } finally {
    driver.close();
  }
}

/** Only a finished, bounded render leaves quarantine. Never route a draft through a live track. */
export async function auditionModule(open: Opener, original?: Opener): Promise<Float32Array> {
  const pcm = original
    ? comparisonAudio((await compareModules(original, open, ['Original', 'Draft'], { seconds: 1, notes: [60], input: 'sine' })).audio)
    : await example(open);
  let peak = 0;
  for (const sample of pcm) peak = Math.max(peak, Math.abs(sample));
  if (!Number.isFinite(peak)) throw new Error('Invalid preview audio.');
  if (!peak) throw new Error('Silent preview. Check the note and level settings.');
  const scale = Math.min(1, 0.35 / peak);
  for (let i = 0; i < pcm.length; i++) {
    const fade = Math.min(1, (pcm.length - 1 - i) / 480);
    pcm[i] = pcm[i]! * scale * fade;
  }
  return pcm;
}
