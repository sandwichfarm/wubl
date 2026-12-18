import { readFileSync } from 'node:fs';
import {
  LinkType, decodeTreeNode, decryptObject, encodeAndHash, encodeTreeNode, encryptObject, fromHex, nhashDecode, nhashEncode, sha256, toHex, type Link,
} from '@hashtree/core';
import { describe, expect, it } from 'vitest';
import { readTreeRef, treeTag } from '../src/files.ts';
import { buildTree, CHUNK, readTree, readTreeFile, treeLimits, type TreeSource } from '../src/hashtree.ts';
import { hash, utf8 } from '../src/wire.ts';

type Vector = { name: string; kind: string } & Record<string, any>;
const vectors = JSON.parse(readFileSync(new URL('./fixtures/hashtree-spec-876cd90.json', import.meta.url), 'utf8')) as Vector[];
const un = (s: string) => Uint8Array.from(s.match(/../g) ?? [], p => parseInt(p, 16));
const of = (kind: string) => vectors.filter(v => v.kind === kind);

describe('hashtree-spec vectors at 876cd90', () => {
  it('runs every kind wubl uses, and names the ones it does not', () => {
    expect(Object.fromEntries([...new Set(vectors.map(v => v.kind))].map(k => [k, of(k).length]))).toEqual({
      chk: 2, manifest: 6, nhash: 2, rnd: 1,
      // Not used: link masks (kind 30064), paid retrieval, groups and drive folders.
      mask: 1, 'paid-message': 13, 'paid-price': 3, 'group-key': 1, 'folder-policy': 1, 'folder-recovery': 1,
    });
  });
  it.each(of('manifest'))('manifest $name', async v => {
    const links: Link[] = v.node.l.map((l: any) => ({ hash: un(l.h), size: l.s, type: l.t, ...(l.n === undefined ? {} : { name: l.n }), ...(l.m ? { meta: l.m } : {}), ...(l.k ? { key: un(l.k) } : {}) }));
    const { data, hash: h } = await encodeAndHash({ type: v.node.t, links });
    expect([toHex(data), toHex(h)]).toEqual([v.msgpack, v.hash]);
    expect(toHex(encodeTreeNode(decodeTreeNode(un(v.msgpack))))).toBe(v.msgpack);
  });
  it.each(of('chk'))('chk $name', async v => {
    const r = await encryptObject(un(v.plaintext), 'chk-v1');
    expect([toHex(r.ciphertext), toHex(r.key), toHex(await sha256(r.ciphertext))]).toEqual([v.ciphertext, '01' + v.chk_key, v.blob_hash]);
  });
  it.each(of('rnd'))('rnd $name (read only: writers must use fresh randomness)', async v => {
    expect(toHex(await sha256(un(v.ciphertext)))).toBe(v.blob_hash);
    expect(toHex(await decryptObject(un(v.ciphertext), un('02' + v.raw_key)))).toBe(v.plaintext);
  });
  it.each(of('nhash'))('nhash $name', v => {
    expect(toHex(nhashDecode(v.nhash).hash)).toBe(v.root_hash);
    expect(nhashEncode(nhashDecode(v.nhash))).toBe(v.nhash);
  });
});

const source = (path: string, bytes: Uint8Array, m = 'audio/wav'): TreeSource => ({ path, x: hash(bytes), size: bytes.byteLength, m, load: async () => bytes });
/** A store holding what `keep` got, plus the plain chunks an uploader reads out of their files. */
async function built(files: TreeSource[], encrypt = false) {
  const blobs = new Map<string, Uint8Array>();
  const tree = await buildTree(files, { encrypt, keep: async (sha, b) => { blobs.set(sha, b.slice()); } });
  for (const b of tree.blobs) if (b.from) blobs.set(b.sha, (await files.find(f => f.x === b.from!.x)!.load()).slice(b.from.offset, b.from.offset + CHUNK));
  expect([...blobs.keys()].sort()).toEqual(tree.blobs.map(b => b.sha).sort());
  const asked: string[] = [];
  return { tree, blobs, asked, read: async (sha: string) => { asked.push(sha); return blobs.get(sha); } };
}
const options = { encrypted: false, maxBytes: 1 << 30 };
const song = () => [
  source('project.json', utf8('{}'), 'application/vnd.wubl.project+json'),
  ...Array.from({ length: 199 }, (_, i) => source(`samples/${hash('s' + i)}.wav`, utf8('sample ' + i))),
];
const long = source('samples/long.wav', new Uint8Array(CHUNK * 2 + 5).map((_, i) => i * 7 + (i >> 16)));

describe('a song as a tree', () => {
  it.each([false, true])('200 files and a long recording come back byte-identical (encrypted: %s)', async encrypted => {
    const files = [...song(), long], w = await built(files, encrypted);
    const list = await readTree(w.tree.root, w.read, { encrypted, key: w.tree.key, maxBytes: 1 << 30 });
    expect(list.map(f => f.path).sort()).toEqual(files.map(f => f.path).sort());
    for (const f of list) expect(hash(await readTreeFile(f, w.read))).toBe(files.find(s => s.path === f.path)!.x);
    expect(list.find(f => f.path === long.path)!.chunks.map(c => c.size)).toEqual([CHUNK, CHUNK, 5]);
    if (encrypted) {
      const secrets = files.flatMap(f => [utf8(f.x), un(f.x), utf8(f.path.split('/').at(-1)!)]).map(b => Buffer.from(b));
      const all = Buffer.concat([...w.blobs.values()]);
      expect(secrets.some(s => all.includes(s))).toBe(false);
      for (const f of files) expect(w.blobs.has(f.x)).toBe(false);
    } else for (const f of files.slice(0, 200)) expect(w.blobs.has(f.x)).toBe(true); // small files are stored once
  });

  it('never seals the same bytes the same way twice', async () => {
    const [a, b] = await Promise.all([built(song().slice(0, 2), true), built(song().slice(0, 2), true)]);
    expect([...a.blobs.keys()].some(k => b.blobs.has(k))).toBe(false);
  });

  it('says what is wrong: no key, a malformed key, another key, a missing part, a tampered part', async () => {
    const w = await built([source('project.json', utf8('{}')), long], true), open = (key?: string) => readTree(w.tree.root, w.read, { encrypted: true, key, maxBytes: 1 << 30 });
    for (const key of [undefined, 'zz', w.tree.key!.slice(2), '02' + '00'.repeat(32)]) await expect(open(key)).rejects.toMatchObject({ fault: 'key' });
    const f = (await open(w.tree.key)).find(x => x.path === long.path)!, sha = f.chunks[1]!.sha, good = w.blobs.get(sha)!;
    w.blobs.delete(sha);
    await expect(readTreeFile(f, w.read)).rejects.toMatchObject({ fault: 'missing' });
    w.blobs.set(sha, good.map((v, i) => i === 99 ? v ^ 1 : v));
    await expect(readTreeFile(f, w.read)).rejects.toMatchObject({ fault: 'invalid' });
  });
});

describe('hostile trees', () => {
  const blobs = new Map<string, Uint8Array>();
  const put = (b: Uint8Array) => { blobs.set(hash(b), b); return fromHex(hash(b)); };
  const node = (type: 1 | 2 | 3, links: Link[]) => put(encodeTreeNode({ type, links }));
  const body = utf8('x'), leaf = (over: Partial<Link> = {}): Link => ({ hash: put(body), size: 1, type: LinkType.Blob, name: 'a.wav', meta: { x: hash(body), m: 'audio/wav' }, ...over });
  const dir = (links: Link[], over: Partial<Link> = {}): Link => ({ hash: node(2, links), size: links.reduce((n, l) => n + l.size, 0), type: LinkType.Dir, name: 'd', ...over });
  let reads = 0;
  const read = async (sha: string) => { reads++; return blobs.get(sha); };
  const open = (root: Uint8Array) => readTree(toHex(root), read, options);

  it('accepts the honest shape these are made from', async () => {
    expect(await open(node(2, [leaf(), dir([leaf()])]))).toHaveLength(2);
  });
  it.each<[string, () => Uint8Array]>([
    ['a parent path', () => node(2, [leaf({ name: '..' })])],
    ['a slash in a name', () => node(2, [leaf({ name: 'a/b' })])],
    ['a reserved name', () => node(2, [leaf({ name: 'CON' })])],
    ['a duplicate name', () => node(2, [leaf(), leaf()])],
    ['names that differ only in case', () => node(2, [leaf({ name: 'A.wav' }), leaf()])],
    ['a file that is also a folder', () => node(2, [leaf({ name: 'D' }), dir([leaf()])])],
    ['no sha256 for a file', () => node(2, [leaf({ meta: { m: 'audio/wav' } })])],
    ['a file as the root', () => node(1, [{ ...leaf(), name: undefined, meta: undefined }])],
    ['a folder of the wrong size', () => node(2, [dir([leaf()], { size: 9 })])],
    ['a file of the wrong size', () => node(2, [leaf({ type: LinkType.File, size: 9, hash: node(1, [{ hash: put(body), size: 1, type: LinkType.Blob }]) })])],
    ['a name inside a file', () => node(2, [leaf({ type: LinkType.File, hash: node(1, [leaf({ meta: undefined })]) })])],
    ['a chunk over 2 MiB', () => node(2, [leaf({ size: CHUNK + 1 })])],
    ['more than the client opens', () => node(2, Array.from({ length: 174 }, (_, i) => leaf({ name: 'f' + i, type: LinkType.File, size: 2 ** 40, hash: put(body) })))],
    ['too many links', () => node(2, Array.from({ length: 175 }, (_, i) => leaf({ name: 'f' + i })))],
    ['fanout bounds that lie', () => node(3, [{ ...dir([leaf()]), name: undefined, meta: { count: 2, first: 'a.wav', last: 'a.wav' } }])],
    ['a key in a public tree', () => node(2, [leaf({ key: new Uint8Array(33).fill(2) })])],
    ['trailing bytes', () => put(Uint8Array.of(...encodeTreeNode({ type: 2, links: [leaf()] }), 0))],
    ['an entry with no type', () => put(un('82a16c9183a168c420' + 'ab'.repeat(32) + 'a16ea161a17300a17402'))],
    ['bytes that are not a manifest', () => put(utf8('hello'))],
    ['no files', () => node(2, [])],
  ])('refuses %s', async (_, make) => { await expect(open(make())).rejects.toThrow(/./); });

  it('refuses a manifest over the size cap before decoding it', async () => {
    await expect(open(put(new Uint8Array(treeLimits.node + 1)))).rejects.toMatchObject({ fault: 'too-big' });
  });
  it('refuses nesting past the depth cap', async () => {
    let l = dir([leaf()]);
    for (let i = 0; i < treeLimits.depth; i++) l = dir([l]);
    await expect(open(l.hash)).rejects.toMatchObject({ fault: 'too-big' });
  });
  it('counts visits, so one folder linked 174 times a level cannot run for ever', async () => {
    let l = dir([leaf()]);
    for (let i = 0; i < 4; i++) { const c = l; l = dir(Array.from({ length: 174 }, (_, j) => ({ ...c, name: 'd' + j }))); }
    reads = 0;
    await expect(open(l.hash)).rejects.toMatchObject({ fault: 'too-big' });
    expect(reads).toBeLessThanOrEqual(treeLimits.visits);
  });
  it('refuses a self-reference even if a hash could be made to match', async () => {
    const root = 'ab'.repeat(32);
    await expect(readTree(root, async () => encodeTreeNode({ type: 2, links: [{ hash: fromHex(root), size: 0, type: 2, name: 'd' }] }), options)).rejects.toMatchObject({ fault: 'invalid' });
  });
});

describe('the via hashtree tag', () => {
  const root = 'a1'.repeat(32), tag = (...t: string[]) => readTreeRef({ tags: [['via', 'hashtree', `blossom:${root}.bdir`, ...t]] });
  it('round-trips, flags what it cannot read and skips what is malformed', () => {
    expect(readTreeRef({ tags: [treeTag({ root, encrypted: false, files: 212, bytes: 9 })] })).toEqual({ root, encrypted: false, supported: true, files: 212, bytes: 9 });
    expect(readTreeRef({ tags: [treeTag({ root, encrypted: true })] })).toEqual({ root, encrypted: true, supported: true });
    expect([tag('v 2'), tag(), tag('v 1', 'enc chk-v1')].map(t => t!.supported)).toEqual([false, false, false]);
    expect(readTreeRef({ tags: [['via', 'hashtree', 'htree://x', 'v 1'], ['via', 'ipfs', 'ipfs://x']] })).toBeUndefined();
    expect(() => treeTag({ root, encrypted: true, files: 3 })).toThrow();
  });
});
