import { gunzipSync } from 'fflate';
import { decodeArtifact } from '@wubl/host/artifact';
import { crc32 } from './analysis/crc32.ts';

async function decompress(bytes: Uint8Array<ArrayBuffer>) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function readBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.readAsDataURL(blob);
  });
}

// fflate does not check the gzip trailer. Bound its output to the original
// length recorded at build time and check the same checksum as the browser.
function inflate(bytes: Uint8Array<ArrayBuffer>, length: number) {
  const trailer = new DataView(bytes.buffer, bytes.byteLength - 8);
  if (trailer.getUint32(4, true) !== length) throw new Error('Embedded Wasm length mismatch');
  const wasm = gunzipSync(bytes, { out: new Uint8Array(length) });
  if (crc32(wasm) !== trailer.getUint32(0, true)) throw new Error('Embedded Wasm checksum mismatch');
  return wasm;
}

// Restore packed binary literals once, during registry evaluation. Even a cold
// project can mount its first frame synchronously from the completed HTML.
export async function embeddedWasm(value: string, length: number): Promise<string> {
  const bytes = decodeArtifact(value);
  const wasm = typeof DecompressionStream === 'undefined'
    ? inflate(bytes, length)
    : await decompress(bytes);
  if ('toBase64' in wasm && typeof wasm.toBase64 === 'function') return wasm.toBase64();
  return readBase64(new Blob([wasm]));
}
