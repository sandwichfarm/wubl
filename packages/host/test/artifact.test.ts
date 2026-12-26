import { afterEach, expect, it, vi } from 'vitest';
import { decodeArtifact } from '@wubl/host/artifact';

afterEach(() => vi.unstubAllGlobals());

it.each([true, false])('delivers fresh exact artifact storage with native decode available = %s', native => {
  const raw = Buffer.from([0, 0x80, 0xfe, 0xff, 0x7f]);
  const text = raw.toString('base64');
  const legacy = vi.fn(atob);
  vi.stubGlobal('atob', legacy);
  if (!native) {
    class LegacyBytes extends Uint8Array {}
    Object.defineProperty(LegacyBytes, 'fromBase64', { value: undefined });
    vi.stubGlobal('Uint8Array', LegacyBytes);
  }
  const first = decodeArtifact(text);
  const second = decodeArtifact(text);
  expect(first.buffer).not.toBe(second.buffer);
  expect(first.buffer.byteLength).toBe(raw.length);
  structuredClone(first, { transfer: [first.buffer] });
  expect(first.buffer.byteLength).toBe(0);
  expect([...second]).toEqual([...raw]);
  expect(legacy).toHaveBeenCalledTimes(native ? 0 : 2);
  expect(() => decodeArtifact('%%%')).toThrow();
});
