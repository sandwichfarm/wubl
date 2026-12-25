import { describe, expect, it, vi } from 'vitest';
import { normaliseBrief } from '../src/sound/brief.ts';
import { decodeDelivered } from '../src/sound/codec.ts';
import { LlmSoundProvider } from '../src/sound/llm.ts';
import type { SoundProvider, SoundRequest } from '../src/sound/provider.ts';
import { ElevenLabsProvider, HttpSoundProvider, type Fetch } from '../src/sound/remote.ts';

const base = 'https://sound.invalid/v1';
const key = async () => 'offline-credential';
const request: SoundRequest = {
  brief: normaliseBrief({ description: 'hello', candidates: 2 }),
  prompt: 'hello', negative: null, count: 2, seed: 3, duration_seconds: 1, idempotency_key: 'greeting',
};

function connection(fetch: Fetch, kind: 'speech' | 'voice' = 'speech') {
  return new LlmSoundProvider({
    connection: 'demo', name: 'Sampler', baseURL: base + '/', kind, key, fetch, parallel: 1,
    info: { id: 'group/singer', input: ['text'], output: ['audio'], tools: false },
  });
}

async function settled(provider: SoundProvider, id: string) {
  return vi.waitFor(async () => {
    const status = await provider.status(id);
    expect(['generating', 'queued']).not.toContain(status.state);
    return status;
  }, { interval: 1 });
}

describe('speech provider negotiation', () => {
  it('looks up voices once, selects WAV over lossy delivery and honours the actual container', async () => {
    const parameters = { voice: { values: [{ id: 'voice-one' }, { id: 'voice-two' }] }, response_format: { enum: ['mp3', 'wav'] } };
    const f = vi.fn<Fetch>(async url => url.includes('/models/')
      ? Response.json({ data: { supported_parameters: parameters } })
      : new Response('fLaC'));
    const p = connection(f);
    const { id } = await p.submit(request);
    expect(await settled(p, id)).toMatchObject({ state: 'completed', completed: 2 });
    expect(f).toHaveBeenCalledTimes(3);
    expect(f.mock.calls[0]![0]).toBe(base + '/audio/speech/models/group/singer');
    for (const [url, init] of f.mock.calls.slice(1)) {
      expect(url).toBe(base + '/audio/speech');
      expect(new Headers(init!.headers).get('authorization')).toBe('Bearer ' + await key());
      expect(JSON.parse(String(init!.body))).toEqual({
        model: 'group/singer', input: 'hello', voice: 'voice-one', response_format: 'wav',
      });
    }
    const results = await p.results(id);
    expect(results.map(x => [x.index, x.format])).toEqual([[0, 'flac'], [1, 'flac']]);
    await expect(p.results(id)).rejects.toThrow(/unknown job/);
  });

  it('labels headerless speech PCM for mono 24 kHz to 48 kHz studio conversion', async () => {
    const f = vi.fn<Fetch>(async url => url.includes('/models/')
      ? Response.json({ voice: ['solo'], response_format: ['pcm'] })
      : new Response(new Int16Array(1200).fill(8192)));
    const p = connection(f);
    const { id } = await p.submit({ ...request, count: 1 });
    expect((await settled(p, id)).state).toBe('completed');
    const audio = (await p.results(id))[0]!;
    expect(audio.format).toBe('pcm_s16_24000_1');
    const pcm = await decodeDelivered(audio.bytes, audio.format);
    expect(pcm).toHaveLength(4800);
    expect(pcm[2000]).toBeCloseTo(0.25, 4);
    expect(pcm[2000]).toBe(pcm[2001]);
  });

  it('falls back to MP3 when discovery is unavailable and keeps successful takes after a partial error', async () => {
    const f = vi.fn<Fetch>()
      .mockRejectedValueOnce(new Error('no metadata'))
      .mockResolvedValueOnce(new Response('upstream busy', { status: 503 }))
      .mockResolvedValueOnce(new Response('encoded voice'));
    const p = connection(f);
    const { id } = await p.submit(request);
    expect(await settled(p, id)).toMatchObject({ state: 'partial', completed: 1, progress: 1 });
    expect(JSON.parse(String(f.mock.calls[1]![1]!.body))).toEqual({ model: 'group/singer', input: 'hello', response_format: 'mp3' });
    const [error, audio] = await p.results(id);
    expect(error!.error).toMatch(/HTTP 503/);
    expect(audio).toMatchObject({ index: 1, format: 'mp3' });
  });
});

describe('multimodal sound replies', () => {
  it.each([
    { output_audio: { data: btoa('OggS') } },
    { input_audio: { data: btoa('OggS') } },
    { audio_url: { url: 'data:audio/ogg;base64,' + btoa('OggS') } },
    { url: 'data:audio/ogg;base64,' + btoa('OggS') },
  ])('finds inline audio in a mixed content response %o', async part => {
    const content = [{ text: 'a take' }, { url: 'https://unrelated.invalid/asset' }, part];
    const f = vi.fn<Fetch>(async () => Response.json({ choices: [{ message: { content } }] }));
    const p = connection(f, 'voice');
    const { id } = await p.submit({ ...request, count: 1 });
    expect((await settled(p, id)).state).toBe('completed');
    const [result] = await p.results(id);
    expect(result!.format).toBe('ogg');
    expect(new TextDecoder().decode(result!.bytes)).toBe('OggS');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('aborts in-flight voice generation and sound effects without submitting the next candidate', async () => {
    for (const vendor of ['voice', 'effects']) {
      const f = vi.fn<Fetch>((_, init) => new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new Error('cancelled')));
      }));
      const p = vendor === 'voice' ? connection(f, 'voice') : new ElevenLabsProvider({ key, fetch: f, parallel: 1 });
      const { id } = await p.submit(request);
      await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
      await p.cancel(id);
      expect(f.mock.calls[0]![1]!.signal!.aborted).toBe(true);
      expect(await settled(p, id)).toMatchObject({ state: 'cancelled', completed: 0 });
      expect(await p.results(id)).toEqual([]);
      expect(f).toHaveBeenCalledTimes(1);
    }
  });
});

describe('sound server HTTP lifecycle', () => {
  it.each([
    ['http://localhost:9000', 'local'], ['http://localhost.', 'local'],
    ['http://127.0.0.2/v1', 'local'], ['http://[::1]:8000', 'local'],
    ['https://localhost.invalid', 'remote'], ['https://127.0.0.1.invalid', 'remote'],
  ] as const)('checks the actual destination of a local provider at %s', async (address, execution) => {
    const f = vi.fn<Fetch>()
      .mockResolvedValueOnce(Response.json({ execution: 'local' }))
      .mockResolvedValueOnce(Response.json({ cost: 0 }))
      .mockResolvedValueOnce(Response.json({ execution: 'remote' }));
    const provider = new HttpSoundProvider('http', 'Voice', { base: address, key, fetch: f });
    expect((await provider.capabilities()).execution).toBe(execution);
    await provider.estimate(request);
    expect(f.mock.calls[1]![1]?.redirect).toBe(execution === 'local' ? 'error' : 'follow');
    expect((await provider.capabilities()).execution).toBe('remote');
  });

  it('sends an authorised reference for estimation and cancels using the escaped job ID', async () => {
    const f = vi.fn<Fetch>()
      .mockResolvedValueOnce(Response.json({ cost: 1.5, unit: 'credits', seconds: 3, basis: 'one batch' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const provider = new HttpSoundProvider('http', 'Local', { base, key, fetch: f });
    const conditioning = { wav: Uint8Array.of(0, 127, 255), strength: 0.7 };
    expect(await provider.estimate({ ...request, conditioning })).toEqual({
      cost: 1.5, unit: 'credits', seconds: 3, basis: 'server: one batch',
    });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(base + '/estimate');
    expect(JSON.parse(String(init!.body)).request.conditioning).toEqual({ wav_base64: 'AH//', strength: 0.7 });
    await provider.cancel('provider:34');
    expect(f).toHaveBeenLastCalledWith(base + '/jobs/provider%3A34', expect.objectContaining({ method: 'DELETE' }));
  });

  it('distinguishes an unknown price from a free one and rejects files with no delivery address', async () => {
    const f = vi.fn<Fetch>()
      .mockResolvedValueOnce(Response.json({ cost: -1 }))
      .mockResolvedValueOnce(Response.json({ cost: 0 }))
      .mockResolvedValueOnce(Response.json({ results: [{ index: 2 }, { index: 3, data: 'AQ==' }] }));
    const p = new HttpSoundProvider('http', 'Local', { base, key, fetch: f });
    expect((await p.estimate(request)).cost).toBeNull();
    expect((await p.estimate(request)).cost).toBe(0);
    const [failed, success] = await p.results('pair');
    expect(failed!.error).toMatch(/result 2 has neither data nor url/);
    expect(success).toMatchObject({ index: 3, bytes: Uint8Array.of(1) });
  });

  it('scrubs the credential from fetch exceptions before returning connection advice', async () => {
    const f: Fetch = async () => { throw new Error('proxy refused ' + await key()); };
    const p = new HttpSoundProvider('http', 'Local', { base, key, fetch: f });
    const failed = p.capabilities();
    await expect(failed).rejects.toThrow(/could not reach.*CORS/);
    await expect(failed).rejects.not.toThrow(await key());
  });
});
