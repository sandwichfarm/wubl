import { expect, it } from 'vitest';
import { decodePcm, encodePcm } from '../src/index.ts';

function checkPcm() {
  const block = new Float32Array([-2, -1, -0.75, -0.5, 0, 0.125, 0.5, 0.75, 1, 2]);
  const codes = new Int16Array([-32768, -32768, -24575, -16383, 0, 4096, 16384, 24575, 32767, 32767]);
  const expected = btoa(String.fromCharCode(...new Uint8Array(codes.buffer)));
  const decoded = Float32Array.from(codes, n => n / 32767);
  expect(encodePcm(block, 'f32')).toBe(block);
  expect(decodePcm(block, 5)).toBe(block);
  expect(encodePcm(block, 'i16b64')).toBe(expected);
  expect(decodePcm(expected, 5)).toEqual(decoded);
  // atob accepts ASCII whitespace and omitted padding.
  expect(decodePcm(' \t' + expected.slice(0, -1) + '\n', 5)).toEqual(decoded);
  for (const bad of [expected + '=', expected + 'A', 'AA=', '!', 'AAAA', '=', 'A', 'ä', '_' + expected.slice(1)]) {
    expect(decodePcm(bad, 5)).toBeNull();
  }
  expect(decodePcm(expected, 4)).toBeNull();
  expect(decodePcm(expected, 6)).toBeNull();
}

it('keeps the original packed stereo format and clipping rules', checkPcm);

it('supports runtimes without typed-array base64 methods', () => {
  const encode = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'toBase64');
  const decode = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64');
  try {
    Reflect.deleteProperty(Uint8Array.prototype, 'toBase64');
    Reflect.deleteProperty(Uint8Array, 'fromBase64');
    checkPcm();
  } finally {
    if (encode) Object.defineProperty(Uint8Array.prototype, 'toBase64', encode);
    if (decode) Object.defineProperty(Uint8Array, 'fromBase64', decode);
  }
});
