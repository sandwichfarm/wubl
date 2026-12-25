import { song } from './agent-session.ts';
import { vi } from 'vitest';
import { SAMPLE_RATE } from '@wubl/engine';
import { runTool } from '../src/agent/tools.ts';
import * as samples from '../src/samples.ts';
export { runTool };

export function editingSong() {
  const s = song();
  s.agentMode = 'autopilot';
  return s;
}

export async function dispatch(s: ReturnType<typeof song>, tool: string, input: object) {
  const out = await runTool(s, tool, input);
  if (!out.ok) throw new Error(out.error);
  return out;
}

export const tone = (frames: number, hz = 220) => Float32Array.from(
  { length: 2 * frames }, (_, i) => .18 * Math.sin(Math.floor(i / 2) * hz * 2 * Math.PI / SAMPLE_RATE),
);

export async function sampleSong(pcm: Float32Array) {
  const info: samples.SampleInfo = {
    id: 'sha256:' + 'ca'.repeat(32), name: 'Keys.wav', frames: pcm.length / 2,
    seconds: pcm.length / (2 * SAMPLE_RATE), bytes: pcm.byteLength, created: 1,
    about: { license: 'own', tags: ['keys'] },
  };
  vi.spyOn(samples, 'listSamples').mockResolvedValue([info]);
  vi.spyOn(samples, 'sampleUsage').mockResolvedValue({ used: pcm.byteLength, budget: 256 * 1024 * 1024 });
  const read = vi.spyOn(samples, 'getSample').mockImplementation(async id => id === info.id ? pcm : null);
  const s = editingSong();
  await s.audioWork.refreshSamples();
  return { s, info, read };
}
