// These signed bytes and results also drive the native CLI regression tests.
import { resolveNapplet } from '@kehto/nip/5d';
import { nip19 } from 'nostr-tools';
import { describe, expect, it } from 'vitest';
import vectors from '../../../rust/verification/tests/publications.json';
import text from '../../../rust/verification/tests/manifest-text.json';
import { verifyDevice } from '../src/resolve.ts';
import { verifyInWasm } from '../src/verification-wasm.ts';

describe('NIP-5D publication parity', () => {
  for (const { name, event, accepted } of text.cases) {
    it(`matches Kehto Web on the signed manifest text for ${name}`, async () => {
      const bytes = new TextEncoder().encode(text.html);
      const byHash = new Map([[event.tags[0]![1]!, bytes]]);
      const web = resolveNapplet({ event: structuredClone(event), fetchBlob: async () => bytes });
      const address = nip19.neventEncode({ id: event.id });
      if (accepted) {
        expect((await web).indexHtml).toBe(text.html);
        await expect(verifyDevice(address, { event, blobs: byHash })).resolves.toMatchObject({ html: text.html, event });
      } else {
        await expect(web).rejects.toMatchObject({ code: 'invalid-manifest' });
        await expect(verifyDevice(address, { event, blobs: new Map() })).rejects.toThrow(/description|lineage/);
      }
    });
  }

  for (const { event, files, expected } of vectors) {
    it(`matches Kehto Web for ${event.kind} ${expected.title}`, async () => {
      const byHash = new Map(files.map(file => [file.sha256, new Uint8Array(file.bytes)]));
      const web = await resolveNapplet({ event: structuredClone(event), fetchBlob: async hash => byHash.get(hash)! });
      const address = nip19.neventEncode({ id: event.id, kind: event.kind, author: event.pubkey });
      const verified = await verifyDevice(address, { event, blobs: byHash });
      expect(verified).toMatchObject({ ...expected, address, event });
      expect(verified.html).toBe(web.indexHtml);
      expect(verified.hash).toBe(web.artifactHash);
      expect(verified.dTag).toBe(web.dTag);
      expect([...verified.blobs.keys()]).toEqual([...byHash.keys()]);
      for (const { path, sha256 } of files) {
        expect(verified.blobs.get(sha256)).toEqual(web.files.get(path));
        expect(verified.blobs.get(sha256)).not.toBe(byHash.get(sha256));
      }
    });
  }

  it('passes a plain binding and identity record through the worker boundary', async () => {
    for (const { event, files, expected } of vectors) {
      const read = async (hash: string) => new Uint8Array(files.find(f => f.sha256 === hash)!.bytes);
      const result = await verifyInWasm(JSON.stringify(event), read);
      expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
      expect(Reflect.ownKeys(result)).toEqual(Object.keys(expected));
      expect(structuredClone(result)).toStrictEqual(expected);
    }
  });

  it('fails before a server hint can escape a forged manifest', async () => {
    const { event } = vectors[0]!;
    let reads = 0;
    const read = async () => { reads++; return new Uint8Array(); };
    await expect(verifyInWasm('null', read)).rejects.toThrow(/malformed/);
    await expect(verifyInWasm(JSON.stringify({ ...event, content: 'changed' }), read)).rejects.toThrow(/signature/);
    expect(reads).toBe(0);
  });

  it('refuses a legacy copy whose second file is missing or changed', async () => {
    const { event, files } = vectors.find(v => v.files.length > 1)!;
    const [entry, resource] = files;
    const address = nip19.neventEncode({ id: event.id });
    const blobs = new Map([[entry!.sha256, new Uint8Array(entry!.bytes)]]);
    await expect(verifyDevice(address, { event, blobs })).rejects.toThrow(/not in the copy/);
    blobs.set(resource!.sha256, new Uint8Array());
    await expect(verifyDevice(address, { event, blobs })).rejects.toThrow(/hash/);
  });
});
