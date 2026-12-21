import { describe, expect, it, vi } from 'vitest';
import { encodeWav, MAX_SAMPLE_FRAMES, SAMPLE_RATE } from '@wubl/engine';
import { hash, parseEvent, track, type ByteProvider, type NostrEvent } from '@wubl/nostr';
import { waveform, waveformTag } from '../../src/nostr/preview-hints.ts';
import { PreviewReader } from '../../src/nostr/preview-reader.ts';
import { client, fakeRelays, HUB, now, person } from './discover-fakes.ts';

const author = person('nadia');
const pcm = new Float32Array([0.25, -0.5, 0.125, 0.75, -0.25, 1, 0, 0]);
const wav = encodeWav(pcm, SAMPLE_RATE, 'f32');
const mp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x44, 1, 2, 3]);
const rendition = (bytes: Uint8Array, m: string, ext: string) => {
  const x = hash(bytes);
  return { x, size: bytes.byteLength, m, url: `https://files.test/${x}.${ext}` };
};
const MP3 = rendition(mp3, 'audio/mpeg', 'mp3'), WAV = rendition(wav, 'audio/wav', 'wav');

/** A mix the way PUBLISH writes it: the MP3 as `url`, the WAV as an `imeta` rendition. */
function mix(d: string, duration: number, ...extra: string[][]): NostrEvent {
  const e = track(author.pk, { d, title: d, artist: 'nadia', duration, audio: MP3, renditions: [WAV], format: 'mp3', facets: ['key:fm'] }, now);
  return author.sign({ ...e, tags: [...e.tags, ...extra] });
}

function reader(events: NostrEvent[]) {
  const parsed = new Map(events.map(e => [parseEvent(e).key, parseEvent(e)]));
  const get = vi.fn<ByteProvider>(({ uri }) => uri.endsWith(WAV.x + '.wav') ? wav : uri.endsWith(MP3.x + '.mp3') ? mp3 : undefined);
  const deps = { client: client(fakeRelays({ [HUB]: events }).io), providers: { https: get, blossom: get } };
  const r = new PreviewReader(key => parsed.get(key)!);
  const id = (e: NostrEvent) => [parseEvent(e).key, e.id] as const;
  return { r, get, deps, id };
}

describe('a mix (kind 36787) in the preview reader', () => {
  it('plays the WAV rendition, with the duration and key the track names', async () => {
    const e = mix('late-tram', 1);
    const { r, get, deps, id } = reader([e]);
    // Planar stereo, as Web Audio copies it.
    expect(await r.audio(...id(e), deps)).toEqual(new Float32Array([0.25, 0.125, -0.25, 0, -0.5, 0.75, 1, 0]));
    expect(get.mock.calls.map(([l]) => l.uri)).toEqual([WAV.url]);
    expect(await r.preview(...id(e), 'local', deps)).toMatchObject({ kind: 'audio', source: 'local', key: 'fm', peaks: waveform(pcm) });
  });

  it('takes the publisher waveform keyed by the main file even though it decodes another rendition', async () => {
    const peaks = new Uint8Array(192).fill(7);
    const e = mix('hinted', 3, waveformTag(MP3.x, peaks));
    const { r, get, deps, id } = reader([e]);
    expect(await r.preview(...id(e), 'auto', deps)).toEqual({ kind: 'audio', source: 'publisher', peaks, bytes: WAV.size, duration: 3, key: 'fm' });
    expect(get).not.toHaveBeenCalled();
  });

  it('gives one line instead of fetching a mix over ten minutes', async () => {
    const e = mix('long', MAX_SAMPLE_FRAMES / SAMPLE_RATE + 1);
    const { r, get, deps, id } = reader([e]);
    await expect(r.preview(...id(e), 'auto', deps)).rejects.toThrow('Over 10 minutes: too long to play here');
    await expect(r.audio(...id(e), deps)).rejects.toThrow('Over 10 minutes');
    expect(get).not.toHaveBeenCalled();
  });
});
