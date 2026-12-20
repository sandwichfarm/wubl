import { describe, expect, it, vi } from 'vitest';
import { RETURN_A, SAMPLE_RATE, TICKS_PER_BAR } from '@wubl/engine';
import { song } from './agent-session.ts';
import { runTool } from '../src/agent/tools.ts';
import { loudness, stereoByStem } from '../src/analysis/audio.ts';
import * as jobs from '../src/audio/render-worker.ts';
import * as ears from '../src/ears.ts';
import * as samples from '../src/samples.ts';

const frames = SAMPLE_RATE / 2;
const bar = frames * 2;
const audio = () => Float32Array.from({ length: 2 * bar }, (_, i) => (i < bar ? 0.1 : 0.2) * Math.sin(i * 0.013));

function retained() {
  const s = song();
  const r: ears.Render = {
    id: 'preview', label: 'verse', at: 1, sampleRate: SAMPLE_RATE, bpm: 120, firstBar: 1,
    bars: [0, frames, 2 * frames], master: audio(), project: s.project, loop: false,
    ms: 14, notRunning: [], performance: [],
    stems: [
      { chain: 0, name: 'Lead', pcm: audio() }, { chain: 1, name: 'Bass', pcm: audio().reverse() },
      { chain: RETURN_A, name: 'Room', pcm: audio() },
    ],
  };
  vi.spyOn(ears, 'getRender').mockReturnValue(r);
  const read = vi.spyOn(jobs, 'readRender');
  const signal = new AbortController().signal;
  const inspect = (what: string, extra = {}) => runTool(s, 'analyse_audio', { what, bars: [2, 2], ...extra }, signal);
  return { s, r, read, inspect, signal };
}

describe('worker readings of retained audio', () => {
  it('sends the selected master and aligned track excerpts for stereo, omitting returns and the project', async () => {
    const { r, read, inspect, signal } = retained();
    const out = await inspect('stereo');
    const [input, sent] = read.mock.calls[0]!;
    expect(sent).toBe(signal);
    expect(input).not.toHaveProperty('project');
    expect(input.pcm.byteOffset).toBe(bar * 4);
    expect(input.pcm).toHaveLength(bar);
    expect(input.others?.map(p => [p.byteOffset, p.length])).toEqual([[bar * 4, bar], [bar * 4, bar]]);
    const image = stereoByStem(r.stems.slice(0, 2).map(t => ({ name: `${t.chain + 1} ${t.name}`, pcm: t.pcm.subarray(bar) })));
    expect(out).toMatchObject({ ok: true, result: { of: 'master', by_track: image } });
  });

  it('reports the selected dynamics and every complete section, copying only sections outside the selected audio', async () => {
    const { s, r, read, inspect } = retained();
    s.editContext(c => ({ ...c, sections: [0, 1, 2].map(n => ({
      id: String(n), name: 'Part ' + (n + 1), startTick: n * TICKS_PER_BAR, lengthTicks: TICKS_PER_BAR, energy: n / 2,
    })) }), 'sections');
    const out = await inspect('dynamics');
    const input = read.mock.calls[0]![0];
    expect(input.others?.map(p => p.length)).toEqual([bar]);
    const lufs = (i: number) => loudness(r.master.subarray(i * bar, (i + 1) * bar), SAMPLE_RATE).integrated_lufs;
    expect(out).toMatchObject({ ok: true, result: {
      loudness: { integrated_lufs: lufs(1) }, per_bar: [{ bar: 2 }],
      sections: [{ section: 'Part 1', lufs: lufs(0), intended_energy: 0 }, { section: 'Part 2', lufs: lufs(1), intended_energy: 0.5 }],
    } });
  });

  it('reads the full stem and groove grid even when the master selection is smaller', async () => {
    const { r, read, inspect } = retained();
    const out = await inspect('spectrum', { track: 1 });
    expect(out).toMatchObject({ ok: true, result: { of: 'track 1', per_bar: [{ bar: 1 }, { bar: 2 }] } });
    expect(read.mock.calls[0]![0].pcm).toBe(r.stems[0]!.pcm);
    const groove = await inspect('groove', { track: 2, relative_to: 1 });
    expect(groove).toMatchObject({ ok: true, result: { of: 'track 2', relative: { to_track: 1 } } });
    const input = read.mock.calls[1]![0];
    expect(input.pcm).toBe(r.stems[1]!.pcm);
    expect(input.others?.[0]).toBe(r.stems[0]!.pcm);
  });

  it('validates missing stems and out-of-range bars before sending audio', async () => {
    const { read, inspect } = retained();
    expect(await inspect('stem', { track: 3 })).toMatchObject({ ok: false, error: expect.stringMatching(/no stem/) });
    expect(await inspect('mix', { bars: [1, 3] })).toMatchObject({ ok: false, error: expect.stringMatching(/bars/) });
    expect(read).not.toHaveBeenCalled();
  });

  it('measures a reference sample independently of the current render', async () => {
    const { read, inspect } = retained();
    const sample = 'sha256:' + 'a'.repeat(64);
    const pcm = audio();
    vi.spyOn(samples, 'getSample').mockResolvedValueOnce(pcm);
    const out = await inspect('reference', { sample });
    expect(out).toMatchObject({ ok: true, result: { sample, seconds: 1, name: null, loudness: loudness(pcm, SAMPLE_RATE) } });
    expect(read.mock.calls[0]![0].pcm).toBe(pcm);
    expect(ears.getRender).not.toHaveBeenCalled();
  });
});
