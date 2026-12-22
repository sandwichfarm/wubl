import { LinkType, encodeTreeNode, fromHex, toHex, type TreeNode } from '@hashtree/core';
import { expect, it, vi } from 'vitest';
import { buildTree, readTree, readTreeFile } from '../src/hashtree.ts';
import { hash, utf8 } from '../src/wire.ts';

const bytes = utf8('shared audio');
const x = hash(bytes);
const pcm = hash('decoded stereo');
const meta = { x, pcm, m: 'audio/wav', role: 'sample' };
const size = bytes.length;
const options = { encrypted: false, maxBytes: size * 2 };
const source = (path: string) => ({ ...meta, path, size, load: async () => bytes });

function store() {
  const blobs = new Map<string, Uint8Array>([[x, bytes]]);
  const keep = async (sha: string, value: Uint8Array) => { blobs.set(sha, value); };
  const node = (tree: TreeNode) => {
    const data = encodeTreeNode(tree), sha = hash(data);
    blobs.set(sha, data);
    return { type: tree.type, size, hash: fromHex(sha) };
  };
  return { keep, node, read: async (sha: string) => blobs.get(sha) };
}

it('retains PCM identity for aliases while uploading a shared public chunk once', async () => {
  const { keep, read } = store();
  const tracks = [source('a.wav'), source('b.wav')];
  const built = await buildTree(tracks, { keep });
  expect(built.blobs.filter(blob => blob.sha === x)).toHaveLength(1);
  expect(built.bytes).toBe(2 * size);
  const entries = await readTree(built.root, read, options);
  expect(entries.map(f => [f.path, f.role, f.pcm, f.x])).toEqual(tracks.map(f => [f.path, f.role, f.pcm, f.x]));
  for (const entry of entries) expect(await readTreeFile(entry, read)).toEqual(bytes);
});

it('walks an additional fanout and file level without allocating multi-gigabyte audio', async () => {
  const { node, read } = store();
  const file = node({ type: LinkType.File, links: [{ hash: fromHex(x), size, type: LinkType.Blob }] });
  const group = node({ type: LinkType.File, links: [file] });
  const name = 'mix.wav';
  const directory = node({ type: LinkType.Dir, links: [{ ...group, name, meta }] });
  const bounds = { count: 1, first: name, last: name };
  const fanout = node({ type: LinkType.Fanout, links: [{ ...directory, meta: bounds }] });
  const root = node({ type: LinkType.Fanout, links: [{ ...fanout, meta: bounds }] });
  const entries = await readTree(toHex(root.hash), read, options);
  expect(entries).toMatchObject([{ ...meta, path: name, chunks: [{ sha: x, size }] }]);
  expect(await readTreeFile(entries[0]!, read)).toEqual(bytes);
});

it('rejects missing file descriptions and malformed role or PCM metadata before reading a chunk', async () => {
  const { node, read } = store();
  const fetch = vi.fn(read);
  for (const description of [undefined, { ...meta, role: 7 }, { ...meta, role: 'unsafe role' }, { ...meta, pcm: 'truncated' }]) {
    const leaf = { name: 'file.wav', hash: fromHex(x), size, type: LinkType.Blob, meta: description };
    const root = node({ type: LinkType.Dir, links: [leaf] });
    await expect(readTree(toHex(root.hash), fetch, options)).rejects.toThrow('not described');
  }
  expect(fetch.mock.calls.map(([sha]) => sha)).not.toContain(x);
});

it('reports a mismatched child key as a damaged part after the encrypted root has opened', async () => {
  const { keep, read } = store();
  const built = await buildTree([source('a.wav'), source('b.wav')], { keep, encrypt: true });
  const entries = await readTree(built.root, read, { ...options, key: built.key, encrypted: true });
  const file = entries[0]!, other = entries[1]!;
  const mixed = { ...file, chunks: [{ ...file.chunks[0]!, key: other.chunks[0]!.key }] };
  await expect(readTreeFile(mixed, read)).rejects.toMatchObject({ fault: 'invalid', message: 'A part of it does not decrypt' });
  expect(await readTreeFile(file, read)).toEqual(bytes);
});
