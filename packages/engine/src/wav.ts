import { WavEncoder } from './generated/export.js';

type Format = 'f32' | 's16';
type Info = Readonly<Record<string, string>>;

// Cap the encoder's Wasm scratch space independently of song duration. Float32
// views preserve a caller's byte offset and retain the original backing store.
const CHUNK = 64 * 1024;

function* samples(pcm: Float32Array) {
  for (let i = 0; i < pcm.length; i += CHUNK) {
    yield pcm.subarray(i, i + CHUNK);
  }
}

/** A render worker can feed the Blob in parts, without concatenating the song twice. */
export function* wavParts(pcm: Float32Array, sampleRate: number): Generator<ArrayBuffer> {
  const encoder = new WavEncoder(false);
  try {
    const width = encoder.sample_bytes();
    yield encoder.header(pcm.length, sampleRate).buffer as ArrayBuffer;
    for (const chunk of samples(pcm)) {
      const part = new Uint8Array(chunk.length * width);
      encoder.write_chunk(chunk, part);
      yield part.buffer;
    }
  } finally {
    encoder.free();
  }
}

/** Stereo float or dithered PCM with an optional UTF-8 RIFF LIST/INFO trailer. */
export function encodeWav(pcm: Float32Array, sampleRate: number, format: Format = 's16', info?: Info): Uint8Array<ArrayBuffer> {
  const encoder = new WavEncoder(format === 'f32');
  try {
    for (const [id, text] of Object.entries(info ?? {})) {
      if (text) encoder.add_info(id, text);
    }
    const header = encoder.header(pcm.length, sampleRate);
    const list = encoder.trailer();
    const width = encoder.sample_bytes();
    const out = new Uint8Array(header.length + pcm.length * width + list.length);
    out.set(header);
    let offset = header.length;
    for (const chunk of samples(pcm)) {
      const end = offset + chunk.length * width;
      encoder.write_chunk(chunk, out.subarray(offset, end));
      offset = end;
    }
    out.set(list, offset);
    return out;
  } finally {
    encoder.free();
  }
}
