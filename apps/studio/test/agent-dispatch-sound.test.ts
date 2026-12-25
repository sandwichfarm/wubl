import { afterEach, expect, it, vi } from 'vitest';
import { dispatch, editingSong, runTool } from './agent-dispatch.ts';
import * as samples from '../src/samples.ts';
import { PROCEDURAL_ID } from '../src/sound/procedural.ts';

const brief = {
  provider: PROCEDURAL_ID, type: 'sustained', description: 'soft organ', root_note: 'C4',
  duration_seconds: .3, attack_ms: 5, candidates: 1, seed: 874,
};

afterEach(samples.resetSampleMemory);

function offline() {
  const request = vi.fn().mockRejectedValue(new Error('network is unavailable'));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('indexedDB', undefined);
  const s = editingSong();
  const sound = (action: string, args: object = {}) => dispatch(s, 'sound', { action, ...args });
  return { s, sound, request };
}

it('quotes a local commission without submitting it or sharing audio', async () => {
  const { sound, request } = offline();
  expect((await sound('providers')).result).toMatchObject({
    providers: [{ id: PROCEDURAL_ID, enabled: true, ready: true, execution: 'local', cost: 'free' }],
    permissions: { remote_allowed: false, audio_sharing: false },
  });
  const reply = await sound('estimate', brief);
  expect(reply.result).toMatchObject({
    provider: PROCEDURAL_ID, sounds: 1, estimate: { cost: 0 }, would_send: { audio: false, seed: 874 },
  });
  expect((await sound('list')).result).toEqual({ commissions: [], lineage: [] });
  expect(request).not.toHaveBeenCalled();
});

it('inspects, attaches and corrects a locally generated candidate without changing the original', async () => {
  const { s, sound, request } = offline();
  // Keep the bytes resident for the lifetime of the in-memory sample store.
  const actual = await vi.importActual<typeof import('../src/samples.ts')>('../src/samples.ts');
  vi.mocked(samples.sampleInfo).mockImplementation(actual.sampleInfo);
  vi.spyOn(samples, 'evictSample').mockImplementation(() => undefined);
  await sound('commission', brief);
  await s.sound.jobs.idle();
  const [job] = s.sound.listFor(false);
  expect(job?.status).toBe('ready');
  const source = job!.candidates[0]!;
  const candidate = source.id;
  const original = await samples.getSample(source.sample!);
  const detail = await sound('status', { job: job!.id, detail: true });
  expect(detail.result).toMatchObject({ candidates: [{
    id: candidate, validation: { duration: { verdict: 'pass' } },
    suggested_fixes: expect.any(Array), artistic_character: 'requires_judgement',
  }] });
  const input = { candidate, attach: ['audio'] };
  const attached = await sound('preview', input);
  expect(attached.media).toMatchObject([{ mime: 'audio/wav', data: expect.stringMatching(/^UklGR/), caption: expect.stringContaining('24 kHz mono') }]);
  vi.spyOn(samples, 'getSample').mockResolvedValueOnce(null);
  expect(await runTool(s, 'sound', { action: 'preview', ...input })).toMatchObject({ ok: false, error: 'its audio is not in this browser' });
  const corrected = await sound('correct', { candidate, fixes: { length_seconds: .1 } });
  expect(corrected.result).toMatchObject({ from: candidate, corrected: { parent: candidate, method: 'correction' } });
  const copy = job!.candidates[1]!;
  const revised = await sound('status', { job: job!.id, detail: true });
  expect(revised.result).toMatchObject({ candidates: [
    { id: candidate },
    { id: copy.id, suggested_fixes: expect.arrayContaining([expect.objectContaining({ ops: { fade_out_ms: 30 } })]) },
  ] });
  expect(copy.sample).not.toBe(source.sample);
  expect(await samples.getSample(copy.sample!)).toHaveLength(2 * 4800);
  expect(await samples.getSample(source.sample!)).toBe(original);
  expect(request).not.toHaveBeenCalled();
});
