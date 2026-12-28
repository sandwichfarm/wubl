# Historical built-in devices

A project saved before standalone FLOW can identify a built-in by name alone. The Studio keeps a separate, lazily imported registry for that case. No entry in this archive grants an application pin for a FLOW guest. An original signed guest still needs its own manifest and verified bytes.

The archive contains the 50 application-owned device documents built at [Wubl fcdf6ae9](https://github.com/sandwichfarm/wubl/tree/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2). The manifest lists their original SHA-256 digests and presentation metadata in registry order. The build checks the archive digest, bounds decompression, authenticates every document and uses the existing registry compressor.

## Reproduce the archive

In a detached checkout of the recorded revision, run `pnpm install --frozen-lockfile` and `pnpm devices`. Use Node 26.14.0. From this directory in the new checkout, point `BASE` to the built historical checkout and run the following check locally.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { brotliCompressSync, constants } from 'node:zlib'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'))
const html = manifest.devices.map(({id, hash}) => {
  const bytes = readFileSync(join(process.env.BASE, 'devices', id, 'dist/device.html'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hash)
  return bytes.toString('utf8')
})
const packed = brotliCompressSync(JSON.stringify(html), {
  params: { [constants.BROTLI_PARAM_QUALITY]: 9 }
})
assert.deepEqual(packed, readFileSync('devices.json.br'))
JS
```

Compiler and compression versions can affect exact output. Keep the recorded digests when byte identity is required.
